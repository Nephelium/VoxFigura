import { describe, expect, it } from 'vitest';
import { msToSamples } from '@vocalcut/core';
import {
  checkedCodaPolicyForPreset,
  cloneCheckedCodaPolicy,
  DEFAULT_CHECKED_CODA_POLICY,
  detectCheckedCodaPreset,
  isCheckedCodaPolicyActive,
  resolveTrackCheckedCodas,
} from '@/components/studio/arranger-checked-coda';
import { compileArrangement, type ArrangementRoll } from '@/components/studio/arranger-compile';
import { deepCloneVoiceDraftFields } from '@/components/studio/arranger-notation-sync';

function buildRoll(
  items: Array<{
    char: string;
    ipa: string;
    gapAfterMs?: number;
    phraseEnd?: boolean;
    language?: ArrangementRoll['voice']['rows'][number]['language'];
  }>,
  bpm = 90,
): ArrangementRoll {
  const spb = Math.round((48000 * 60) / bpm);
  let cur = msToSamples(160);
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
      rows: items.map((item) => ({
        char: item.char,
        ipa: item.ipa,
        phraseEnd: Boolean(item.phraseEnd),
        language: item.language,
      })),
      lyricsText: items.map((i) => i.char).join(''),
      fullScoreStr: items.map(() => '《1》').join(' '),
    },
  };
}

const BASE_OPTS = {
  clipId: 'clip_checked_coda_test',
  speakerId: 'v1',
  speaker: 'JD2',
  bpm: 90,
  tonic: 'C3' as const,
  readingStandard: 'builtin:ltc-unt',
  referenceHz: 220,
  leadEnabled: true,
  leadMs: 75,
  biasMs: 0,
  dampingRate: 28,
  vibrato: false,
};

describe('arranger checked-tone stop coda rules', () => {
  it('stays strictly inactive under default policy and matches omitted policy bit-for-bit', () => {
    expect(isCheckedCodaPolicyActive(undefined)).toBe(false);
    expect(isCheckedCodaPolicyActive(DEFAULT_CHECKED_CODA_POLICY)).toBe(false);
    expect(detectCheckedCodaPreset(DEFAULT_CHECKED_CODA_POLICY)).toBe('default');
    expect(detectCheckedCodaPreset(checkedCodaPolicyForPreset('singing_smooth'))).toBe('singing_smooth');
    expect(detectCheckedCodaPreset(checkedCodaPolicyForPreset('omit_all'))).toBe('omit_all');

    const roll = buildRoll([
      { char: '客', ipa: 'kʰek̚' },
      { char: '船', ipa: 'dʑwɛn' },
      { char: '落', ipa: 'loʔ', phraseEnd: true },
    ]);
    const a = compileArrangement(roll, BASE_OPTS);
    const b = compileArrangement(roll, { ...BASE_OPTS, checkedCodaPolicy: cloneCheckedCodaPolicy() });
    expect(a.clip).toBeDefined();
    expect(b.clip).toBeDefined();
    expect(b.clip!.syllables.syl_1.segments.map((s) => [s.ipa, s.start_smp, s.end_smp]))
      .toEqual(a.clip!.syllables.syl_1.segments.map((s) => [s.ipa, s.start_smp, s.end_smp]));
  });

  it('omits stop codas before consonants under omit_all while leaving original row IPA untouched', () => {
    const roll = buildRoll([
      { char: '客', ipa: 'kʰek̚' },
      { char: '船', ipa: 'dʑwɛn' },
      { char: '落', ipa: 'loʔ', phraseEnd: true },
    ]);
    const policy = checkedCodaPolicyForPreset('singing_smooth');
    const res = compileArrangement(roll, { ...BASE_OPTS, checkedCodaPolicy: policy });
    expect(res.clip).toBeDefined();

    // 客 before consonant 船: -k̚ omitted -> ['kʰ', 'e']
    expect(res.clip!.syllables.syl_1.segments.map((s) => s.ipa)).toEqual(['kʰ', 'e']);
    // 落 at phrase end: kept under singing_smooth -> ['l', 'o', 'ʔ']
    expect(res.clip!.syllables.syl_3.segments.map((s) => s.ipa)).toEqual(['l', 'o', 'ʔ']);
    // Original input row IPA is never mutated
    expect(roll.voice.rows[0].ipa).toBe('kʰek̚');
  });

  it('supports consonant-class filtering and homorganic-only omission before consonants', () => {
    const rows = [
      { phones: ['k', 'i', 'p̚'], language: 'ltc', breakAfter: false }, // before labial p -> homorganic obstruent
      { phones: ['p', 'i'], language: 'ltc', breakAfter: false },
      { phones: ['k', 'i', 'p̚'], language: 'ltc', breakAfter: false }, // before coronal tʰ -> non-homorganic obstruent
      { phones: ['tʰ', 'ɛ', 'n'], language: 'ltc', breakAfter: false },
      { phones: ['kʰ', 'e', 'k̚'], language: 'ltc', breakAfter: false }, // before fricative s -> fricative
      { phones: ['s', 'a'], language: 'ltc', breakAfter: false },
      { phones: ['kʰ', 'e', 'k̚'], language: 'ltc', breakAfter: false }, // before sonorant l -> sonorant
      { phones: ['l', 'ɑ', 'i'], language: 'ltc', breakAfter: true },
    ];

    // 1. Obstruents only (non-homorganic allowed): omits both kip̚ before p and tʰ, keeps before s and l
    const obsOnly = resolveTrackCheckedCodas(rows, {
      beforeConsonant: 'omit_selected',
      consonantFilter: { obstruents: true, fricatives: false, sonorants: false, homorganicOnly: false },
    }, { readingStandard: 'builtin:ltc-unt' });
    expect(obsOnly.phonesByRow[0]).toEqual(['k', 'i']);
    expect(obsOnly.phonesByRow[2]).toEqual(['k', 'i']);
    expect(obsOnly.phonesByRow[4]).toEqual(['kʰ', 'e', 'k̚']);
    expect(obsOnly.phonesByRow[6]).toEqual(['kʰ', 'e', 'k̚']);
    expect(obsOnly.summary).toMatchObject({ totalChecked: 4, omitted: 2, kept: 2 });

    // 2. Homorganic obstruents only: omits kip̚ before p, keeps kip̚ before tʰ
    const homorganic = resolveTrackCheckedCodas(rows, {
      beforeConsonant: 'omit_selected',
      consonantFilter: { obstruents: true, fricatives: false, sonorants: false, homorganicOnly: true },
    }, { readingStandard: 'builtin:ltc-unt' });
    expect(homorganic.phonesByRow[0]).toEqual(['k', 'i']);
    expect(homorganic.phonesByRow[2]).toEqual(['k', 'i', 'p̚']);
    expect(homorganic.summary).toMatchObject({ totalChecked: 4, omitted: 1, kept: 3 });

    // 3. Fricatives & sonorants selected: omits before s and l, keeps before p and tʰ
    const fricSon = resolveTrackCheckedCodas(rows, {
      beforeConsonant: 'omit_selected',
      consonantFilter: { obstruents: false, fricatives: true, sonorants: true, homorganicOnly: false },
    }, { readingStandard: 'builtin:ltc-unt' });
    expect(fricSon.phonesByRow[0]).toEqual(['k', 'i', 'p̚']);
    expect(fricSon.phonesByRow[2]).toEqual(['k', 'i', 'p̚']);
    expect(fricSon.phonesByRow[4]).toEqual(['kʰ', 'e']);
    expect(fricSon.phonesByRow[6]).toEqual(['kʰ', 'e']);

    // 4. Keep before homorganic consonants only (all classes checked): keeps kip̚ before p, omits kip̚ before tʰ and kʰek̚ before s/l
    const keepHomAll = resolveTrackCheckedCodas(rows, {
      beforeConsonant: 'omit_selected',
      consonantFilter: { obstruents: true, fricatives: true, sonorants: true, homorganicOnly: false, keepHomorganic: true },
    }, { readingStandard: 'builtin:ltc-unt' });
    expect(keepHomAll.phonesByRow[0]).toEqual(['k', 'i', 'p̚']);
    expect(keepHomAll.phonesByRow[2]).toEqual(['k', 'i']);
    expect(keepHomAll.phonesByRow[4]).toEqual(['kʰ', 'e']);
    expect(keepHomAll.phonesByRow[6]).toEqual(['kʰ', 'e']);
    expect(keepHomAll.summary).toMatchObject({ totalChecked: 4, omitted: 3, kept: 1 });

    // 5. Keep before homorganic consonants only (no class boxes checked): still applies across all consonant classes
    const keepHomStandalone = resolveTrackCheckedCodas(rows, {
      beforeConsonant: 'omit_selected',
      consonantFilter: { obstruents: false, fricatives: false, sonorants: false, homorganicOnly: false, keepHomorganic: true },
    }, { readingStandard: 'builtin:ltc-unt' });
    expect(keepHomStandalone.phonesByRow[0]).toEqual(['k', 'i', 'p̚']);
    expect(keepHomStandalone.phonesByRow[2]).toEqual(['k', 'i']);
    expect(keepHomStandalone.phonesByRow[4]).toEqual(['kʰ', 'e']);
    expect(keepHomStandalone.phonesByRow[6]).toEqual(['kʰ', 'e']);

    // 6. Keep before homorganic consonants restricted to obstruents only: keeps before p/s/l, omits only heterorganic obstruent tʰ
    const keepHomObs = resolveTrackCheckedCodas(rows, {
      beforeConsonant: 'omit_selected',
      consonantFilter: { obstruents: true, fricatives: false, sonorants: false, homorganicOnly: false, keepHomorganic: true },
    }, { readingStandard: 'builtin:ltc-unt' });
    expect(keepHomObs.phonesByRow[0]).toEqual(['k', 'i', 'p̚']);
    expect(keepHomObs.phonesByRow[2]).toEqual(['k', 'i']);
    expect(keepHomObs.phonesByRow[4]).toEqual(['kʰ', 'e', 'k̚']);
    expect(keepHomObs.phonesByRow[6]).toEqual(['kʰ', 'e', 'k̚']);

    // 7. Mutual exclusion in cloneCheckedCodaPolicy
    const normalized = cloneCheckedCodaPolicy({
      beforeConsonant: 'omit_selected',
      consonantFilter: { obstruents: true, fricatives: false, sonorants: false, homorganicOnly: true, keepHomorganic: true },
    });
    expect(normalized.consonantFilter.homorganicOnly).toBe(true);
    expect(normalized.consonantFilter.keepHomorganic).toBe(false);
  });

  it('performs audible release liaison before vowels and strips juncture glottal onset ʔ when enabled', () => {
    const roll = buildRoll([
      { char: '一', ipa: 'ʔit̚' },
      { char: '安', ipa: 'ʔɑn' },
      { char: '客', ipa: 'kʰek̚' },
      { char: '啊', ipa: 'a', phraseEnd: true },
    ]);

    // With treatGlottalOnsetAsVowel=true (default): both ʔit̚+ʔɑn and kʰek̚+a release & liaise
    const liaison = compileArrangement(roll, {
      ...BASE_OPTS,
      checkedCodaPolicy: cloneCheckedCodaPolicy({
        beforeVowel: 'release',
        treatGlottalOnsetAsVowel: true,
      }),
    });
    expect(liaison.clip).toBeDefined();
    expect(liaison.clip!.syllables.syl_1.segments.map((s) => s.ipa)).toEqual(['ʔ', 'i', 't']);
    expect(liaison.clip!.syllables.syl_1.coda_release).toBe('released');
    expect(liaison.clip!.syllables.syl_1.segments[2].stop_timing?.release_ms).toBeGreaterThan(1);
    // Juncture ʔ on 安 is stripped for smooth liaison
    expect(liaison.clip!.syllables.syl_2.segments.map((s) => s.ipa)).toEqual(['ɑ', 'n']);
    // Bare vowel liaison
    expect(liaison.clip!.syllables.syl_3.segments.map((s) => s.ipa)).toEqual(['kʰ', 'e', 'k']);
    expect(liaison.clip!.syllables.syl_3.coda_release).toBe('released');

    // With treatGlottalOnsetAsVowel=false: ʔɑn counts as consonant-initial (obstruent), so ʔ is preserved
    const bareOnly = compileArrangement(roll, {
      ...BASE_OPTS,
      checkedCodaPolicy: cloneCheckedCodaPolicy({
        beforeConsonant: 'omit_all',
        beforeVowel: 'release',
        treatGlottalOnsetAsVowel: false,
      }),
    });
    expect(bareOnly.clip).toBeDefined();
    expect(bareOnly.clip!.syllables.syl_1.segments.map((s) => s.ipa)).toEqual(['ʔ', 'i']);
    expect(bareOnly.clip!.syllables.syl_2.segments.map((s) => s.ipa)).toEqual(['ʔ', 'ɑ', 'n']);
    expect(bareOnly.clip!.syllables.syl_3.segments.map((s) => s.ipa)).toEqual(['kʰ', 'e', 'k']);
  });

  it('distinguishes rest gaps (>= 95 ms) as pause environment rather than following consonant/vowel', () => {
    const roll = buildRoll([
      { char: '客', ipa: 'kʰek̚', gapAfterMs: 180 },
      { char: '船', ipa: 'dʑwɛn', phraseEnd: true },
    ]);
    const res = compileArrangement(roll, {
      ...BASE_OPTS,
      checkedCodaPolicy: cloneCheckedCodaPolicy({
        beforeConsonant: 'omit_all',
        beforePause: 'release',
      }),
    });
    expect(res.clip).toBeDefined();
    // Because there is a 180 ms rest before 船, beforePause='release' wins over beforeConsonant='omit_all'
    expect(res.clip!.syllables.syl_1.segments.map((s) => s.ipa)).toEqual(['kʰ', 'e', 'k']);
    expect(res.clip!.syllables.syl_1.coda_release).toBe('released');
  });

  it('protects Old Chinese rising-tone -ʔ and non-Sinitic English stops unless explicitly opted in', () => {
    const ocRows = [
      { phones: ['l', 'a', 'ʔ'], language: 'ltc', breakAfter: false },
      { phones: ['p', 'a'], language: 'ltc', breakAfter: true },
    ];
    const ocSafe = resolveTrackCheckedCodas(
      ocRows,
      { beforeConsonant: 'omit_all', includeNonCheckedStops: false },
      { readingStandard: 'builtin:ltc-zhengzhang-oc' },
    );
    expect(ocSafe.phonesByRow[0]).toEqual(['l', 'a', 'ʔ']);
    expect(ocSafe.summary.totalChecked).toBe(0);

    const ocForce = resolveTrackCheckedCodas(
      ocRows,
      { beforeConsonant: 'omit_all', includeNonCheckedStops: true },
      { readingStandard: 'builtin:ltc-zhengzhang-oc' },
    );
    expect(ocForce.phonesByRow[0]).toEqual(['l', 'a']);
    expect(ocForce.summary.omitted).toBe(1);

    const enRows = [
      { phones: ['k', 'æ', 't'], language: 'en', breakAfter: false },
      { phones: ['s', 'ɪ', 't'], language: 'en', breakAfter: true },
    ];
    const enSafe = resolveTrackCheckedCodas(
      enRows,
      { beforeConsonant: 'omit_all', includeNonCheckedStops: false },
      { readingStandard: 'cmudict', trackLanguage: 'en' },
    );
    expect(enSafe.phonesByRow[0]).toEqual(['k', 'æ', 't']);
    expect(enSafe.summary.totalChecked).toBe(0);

    const enForce = resolveTrackCheckedCodas(
      enRows,
      { beforeConsonant: 'omit_all', includeNonCheckedStops: true },
      { readingStandard: 'cmudict', trackLanguage: 'en' },
    );
    expect(enForce.phonesByRow[0]).toEqual(['k', 'æ']);
  });

  it('supports independent oral vs glottal coda toggles and deep-clones policy cleanly', () => {
    const rows = [
      { phones: ['kʰ', 'e', 'k̚'], language: 'ltc', breakAfter: false },
      { phones: ['l', 'o', 'ʔ'], language: 'ltc', breakAfter: false },
      { phones: ['p', 'a'], language: 'ltc', breakAfter: true },
    ];
    const glottalOnly = resolveTrackCheckedCodas(rows, {
      applyOralStops: false,
      applyGlottalStop: true,
      beforeConsonant: 'omit_all',
    }, { readingStandard: 'builtin:ltc-unt' });
    expect(glottalOnly.phonesByRow[0]).toEqual(['kʰ', 'e', 'k̚']);
    expect(glottalOnly.phonesByRow[1]).toEqual(['l', 'o']);

    const part = {
      rows: [],
      checkedCodaPolicy: checkedCodaPolicyForPreset('singing_smooth'),
    };
    const cloned = deepCloneVoiceDraftFields(part);
    cloned.checkedCodaPolicy!.consonantFilter.fricatives = true;
    expect(part.checkedCodaPolicy.consonantFilter.fricatives).toBe(false);
  });
});
