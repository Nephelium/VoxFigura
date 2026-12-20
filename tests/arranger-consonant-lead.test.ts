import { describe, expect, it } from 'vitest';
import { msToSamples } from '@vocalcut/core';
import {
  classifyOnsetPreBeatClass,
  cloneConsonantLeadPolicy,
  consonantLeadPolicyForPreset,
  DEFAULT_CONSONANT_LEAD_POLICY,
  detectConsonantLeadPreset,
  isConsonantLeadPolicyEnabled,
  resolveConsonantLeadPolicy,
  summarizeTrackConsonantLead,
} from '@/components/studio/arranger-consonant-lead';
import { compileArrangement, type ArrangementRoll } from '@/components/studio/arranger-compile';
import { deepCloneVoiceDraftFields } from '@/components/studio/arranger-notation-sync';

function buildRoll(
  items: Array<{
    char: string;
    ipa: string;
    gapAfterMs?: number;
  }>,
  bpm = 90,
): ArrangementRoll {
  const spb = Math.round((48000 * 60) / bpm);
  let cur = msToSamples(180);
  const notes = items.map((item, rowIdx) => {
    const startSmp = cur;
    const endSmp = startSmp + spb;
    cur = endSmp + msToSamples(item.gapAfterMs ?? 0);
    return { rowIdx, hz: 261.63, startSmp, endSmp, dynamic: 0, pressurePa: 800 };
  });
  return {
    ok: true,
    issueMsg: '',
    notes,
    endSmp: cur,
    voice: {
      rows: items.map((item) => ({ char: item.char, ipa: item.ipa, phraseEnd: false })),
      lyricsText: items.map((i) => i.char).join(''),
      fullScoreStr: items.map(() => '《1》').join(' '),
    },
  };
}

const BASE_OPTS = {
  clipId: 'clip_cons_lead_test',
  speakerId: 'v1',
  speaker: 'JD2',
  bpm: 90,
  tonic: 'C3' as const,
  referenceHz: 220,
  leadEnabled: true,
  leadMs: 75,
  biasMs: 0,
  dampingRate: 28,
  vibrato: false,
};

describe('arranger configurable consonant pre-beat rules', () => {
  it('classifies onset segments accurately across voiceless, voiced, and medial categories', () => {
    expect(classifyOnsetPreBeatClass({ ipa: 'pʰ', role: 'onset', voiced: false })).toBe('voicelessStops');
    expect(classifyOnsetPreBeatClass({ ipa: 'tɕ', role: 'onset', voiced: false })).toBe('voicelessStops');
    expect(classifyOnsetPreBeatClass({ ipa: 'ʔ', role: 'onset', voiced: false })).toBe('voicelessStops');
    expect(classifyOnsetPreBeatClass({ ipa: 's', role: 'onset', voiced: false })).toBe('voicelessFricatives');
    expect(classifyOnsetPreBeatClass({ ipa: 'm̥', role: 'onset', voiced: false })).toBe('voicelessFricatives');
    expect(classifyOnsetPreBeatClass({ ipa: 'b', role: 'onset', voiced: true })).toBe('voicedStops');
    expect(classifyOnsetPreBeatClass({ ipa: 'ɡ', role: 'onset', voiced: true })).toBe('voicedStops');
    expect(classifyOnsetPreBeatClass({ ipa: 'dʑ', role: 'onset', voiced: true })).toBe('voicedAffricates');
    expect(classifyOnsetPreBeatClass({ ipa: 'dz', role: 'onset', voiced: true })).toBe('voicedAffricates');
    expect(classifyOnsetPreBeatClass({ ipa: 'v', role: 'onset', voiced: true })).toBe('voicedFricatives');
    expect(classifyOnsetPreBeatClass({ ipa: 'ɦ', role: 'onset', voiced: true })).toBe('voicedFricatives');
    expect(classifyOnsetPreBeatClass({ ipa: 'm', role: 'onset', voiced: true })).toBe('voicedSonorants');
    expect(classifyOnsetPreBeatClass({ ipa: 'l', role: 'onset', voiced: true })).toBe('voicedSonorants');
    expect(classifyOnsetPreBeatClass({ ipa: 'β̞', role: 'onset', voiced: true })).toBe('voicedSonorants');
    expect(classifyOnsetPreBeatClass({ ipa: 'j', role: 'onset', voiced: true })).toBe('medials');
    expect(classifyOnsetPreBeatClass({ ipa: 'w', role: 'onset', voiced: true })).toBe('medials');
    expect(classifyOnsetPreBeatClass({ ipa: 'u', role: 'onset', voiced: true })).toBe('medials');
    expect(classifyOnsetPreBeatClass({ ipa: 'a', role: 'nucleus', voiced: true })).toBeNull();
  });

  it('preserves exact default voiceless-only behavior and preset detection', () => {
    expect(detectConsonantLeadPreset(DEFAULT_CONSONANT_LEAD_POLICY)).toBe('voiceless');
    expect(detectConsonantLeadPreset(consonantLeadPolicyForPreset('off'))).toBe('off');
    expect(detectConsonantLeadPreset(consonantLeadPolicyForPreset('voiceless_voiced_stops'))).toBe('voiceless_voiced_stops');
    expect(detectConsonantLeadPreset(consonantLeadPolicyForPreset('all_consonants'))).toBe('all_consonants');
    expect(isConsonantLeadPolicyEnabled(consonantLeadPolicyForPreset('off'))).toBe(false);
    expect(isConsonantLeadPolicyEnabled(resolveConsonantLeadPolicy(false, consonantLeadPolicyForPreset('all_consonants')))).toBe(false);

    const roll = buildRoll([
      { char: '天', ipa: 'tʰjɛn' },
      { char: '时', ipa: 'dʑɨ' },
      { char: '别', ipa: 'bjɛt̚' },
      { char: '茫', ipa: 'mɑŋ' },
    ]);
    const omitted = compileArrangement(roll, BASE_OPTS);
    const explicit = compileArrangement(roll, {
      ...BASE_OPTS,
      consonantLeadPolicy: cloneConsonantLeadPolicy(DEFAULT_CONSONANT_LEAD_POLICY),
    });
    expect(omitted.clip).toBeDefined();
    expect(explicit.clip).toBeDefined();
    for (const sid of omitted.clip!.syllable_order) {
      expect(explicit.clip!.syllables[sid].segments.map((s) => [s.ipa, s.start_smp, s.end_smp]))
        .toEqual(omitted.clip!.syllables[sid].segments.map((s) => [s.ipa, s.start_smp, s.end_smp]));
    }
    // Default keeps voiced affricate dʑ and voiced stop b on the beat
    expect(omitted.clip!.syllables.syl_2.segments[0].start_smp).toBe(roll.notes[1].startSmp);
    expect(omitted.clip!.syllables.syl_3.segments[0].start_smp).toBe(roll.notes[2].startSmp);
  });

  it('anticipates voiced stops and voiced affricates while keeping medials and sonorants on the beat', () => {
    const roll = buildRoll([
      { char: '啊', ipa: 'a' },
      { char: '时', ipa: 'dʑɨ' },
      { char: '别', ipa: 'bjɛt̚' },
      { char: '船', ipa: 'dʑwɛn' },
      { char: '茫', ipa: 'mɑŋ' },
      { char: '微', ipa: 'vɛi' },
    ]);
    const res = compileArrangement(roll, {
      ...BASE_OPTS,
      consonantLeadPolicy: consonantLeadPolicyForPreset('voiceless_voiced_stops'),
    });
    expect(res.clip).toBeDefined();
    const clip = res.clip!;

    // 时 [dʑ ɨ]: dʑ anticipates before beat 1, vowel ɨ starts right on beat 1
    expect(clip.syllables.syl_2.segments[0].start_smp).toBeLessThan(roll.notes[1].startSmp);
    expect(clip.syllables.syl_2.segments[1].start_smp).toBe(roll.notes[1].startSmp);

    // 别 [b j ɛ t̚]: b anticipates before beat 2, medial j stays on beat 2
    expect(clip.syllables.syl_3.segments[0].start_smp).toBeLessThan(roll.notes[2].startSmp);
    expect(clip.syllables.syl_3.segments[1].ipa).toBe('j');
    expect(clip.syllables.syl_3.segments[1].start_smp).toBe(roll.notes[2].startSmp);

    // 船 [dʑ w ɛ n]: dʑ anticipates before beat 3, medial w stays on beat 3
    expect(clip.syllables.syl_4.segments[0].start_smp).toBeLessThan(roll.notes[3].startSmp);
    expect(clip.syllables.syl_4.segments[1].ipa).toBe('w');
    expect(clip.syllables.syl_4.segments[1].start_smp).toBe(roll.notes[3].startSmp);

    // 茫 [m ɑ ŋ] & 微 [v ɛ i]: nasal and voiced fricative remain on beat
    expect(clip.syllables.syl_5.segments[0].start_smp).toBe(roll.notes[4].startSmp);
    expect(clip.syllables.syl_6.segments[0].start_smp).toBe(roll.notes[5].startSmp);
  });

  it('supports independent class selection including voiced fricatives, sonorants, and medials', () => {
    const roll = buildRoll([
      { char: '啊', ipa: 'a' },
      { char: '船', ipa: 'dʑwɛn' },
      { char: '茫', ipa: 'mɑŋ' },
      { char: '微', ipa: 'vɛi' },
    ]);
    const allWithMedials = compileArrangement(roll, {
      ...BASE_OPTS,
      consonantLeadPolicy: {
        ...consonantLeadPolicyForPreset('all_consonants'),
        medials: true,
      },
    });
    expect(allWithMedials.clip).toBeDefined();
    const clip = allWithMedials.clip!;
    // 船 [dʑ w ɛ n]: both dʑ and w anticipate before beat 1, nucleus ɛ lands on beat 1
    expect(clip.syllables.syl_2.segments[0].start_smp).toBeLessThan(roll.notes[1].startSmp);
    expect(clip.syllables.syl_2.segments[1].start_smp).toBeLessThan(roll.notes[1].startSmp);
    expect(clip.syllables.syl_2.segments[2].start_smp).toBe(roll.notes[1].startSmp);
    // 茫 [m] and 微 [v] anticipate before their beats
    expect(clip.syllables.syl_3.segments[0].start_smp).toBeLessThan(roll.notes[2].startSmp);
    expect(clip.syllables.syl_4.segments[0].start_smp).toBeLessThan(roll.notes[3].startSmp);
  });

  it('disables all pre-beat when preset is off or leadEnabled is false', () => {
    const roll = buildRoll([
      { char: '啊', ipa: 'a' },
      { char: '天', ipa: 'tʰjɛn' },
      { char: '时', ipa: 'dʑɨ' },
    ]);
    const offRes = compileArrangement(roll, {
      ...BASE_OPTS,
      consonantLeadPolicy: consonantLeadPolicyForPreset('off'),
    });
    expect(offRes.clip).toBeDefined();
    expect(offRes.clip!.syllables.syl_2.segments[0].start_smp).toBe(roll.notes[1].startSmp);
    expect(offRes.clip!.syllables.syl_3.segments[0].start_smp).toBe(roll.notes[2].startSmp);
  });

  it('summarizes track pre-beat counts and deep-clones consonantLeadPolicy in voice drafts', () => {
    const rows = [
      { phones: ['a'] },
      { phones: ['tʰ', 'j', 'ɛ', 'n'] },
      { phones: ['dʑ', 'ɨ'] },
      { phones: ['m', 'ɑ', 'ŋ'] },
    ];
    expect(summarizeTrackConsonantLead(rows, DEFAULT_CONSONANT_LEAD_POLICY)).toEqual({
      totalWithOnset: 3,
      preBeatSyllables: 1,
      onBeatSyllables: 2,
      preBeatSegments: 1,
    });
    expect(summarizeTrackConsonantLead(rows, consonantLeadPolicyForPreset('voiceless_voiced_stops'))).toEqual({
      totalWithOnset: 3,
      preBeatSyllables: 2,
      onBeatSyllables: 1,
      preBeatSegments: 2,
    });

    const original = {
      rows: [],
      consonantLeadPolicy: consonantLeadPolicyForPreset('voiceless_voiced_stops'),
    };
    const cloned = deepCloneVoiceDraftFields(original);
    expect(cloned.consonantLeadPolicy).toEqual(original.consonantLeadPolicy);
    expect(cloned.consonantLeadPolicy).not.toBe(original.consonantLeadPolicy);
  });
});
