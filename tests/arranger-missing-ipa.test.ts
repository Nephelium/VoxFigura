import { describe, expect, it } from 'vitest';
import { saveDialect, deleteDialect } from '@/data/dialect-user-library';
import { deleteUserLexiconBook, importUserLexiconBook, makeUserLexiconEntry } from '@/data/user-lexicon';
import { compileArrangement } from '@/components/studio/arranger-compile';
import { analyzeLyrics, type LyricRow } from '@/components/studio/arranger-edit';
import {
  applyMissingIpaFix,
  collectMissingIpaSummary,
  formatMissingCharsPreview,
  lookupHomophoneReadingsInDictionary,
} from '@/components/studio/arranger-missing-ipa';
import { pipaXingExample } from '@/components/studio/pipa-xing-example';

describe('arranger missing IPA layout preservation, locator, homophone lookup & fix', () => {
  it('collects and groups missing-IPA occurrences across Pipa Xing in Shanghai Wu', async () => {
    const rows = await analyzeLyrics(pipaXingExample.lyrics, 'builtin:dia-wuu-sh', 'JD2', false, {
      primaryLang: 'zh',
      singing: true,
    });
    const boundIds = new Set(rows.slice(0, 100).map((r) => r.id));
    const summary = collectMissingIpaSummary(rows, boundIds);

    expect(summary.occurrences).toHaveLength(30);
    expect(summary.occurrences[0]?.char).toBe('浔');
    expect(summary.occurrences[0]?.ordinal).toBe(1);
    expect(summary.occurrences[0]?.boundToNote).toBe(true);
    expect(summary.boundOccurrences.length).toBeGreaterThan(0);
    expect(summary.boundOccurrences.length).toBeLessThan(summary.occurrences.length);

    const caoGroup = summary.groups.find((g) => g.char === '嘈');
    expect(caoGroup?.count).toBeGreaterThan(1);
    expect(formatMissingCharsPreview(summary.groups, 3)).toContain('等');
  });

  it('keeps arrangement compilable for piano-roll display via placeholder while still blocking strict synthesis', async () => {
    const shRows = await analyzeLyrics('浔阳江', 'builtin:dia-wuu-sh', 'JD2', false, {
      primaryLang: 'zh',
      singing: true,
    });
    expect(shRows[0]?.ipa).toBe('');
    expect(shRows[1]?.ipa).toBeTruthy();

    const roll = {
      ok: true,
      issueMsg: '',
      voice: {
        rows: shRows.map((row) => ({ ...row, readingChoices: row.choices })),
        lyricsText: '浔阳江',
        fullScoreStr: '[1]/ [2]/ [3]/',
      },
      notes: [
        { rowIdx: 0, hz: 261.63, startSmp: 0, endSmp: 24000, dynamic: 0, pressurePa: 820 },
        { rowIdx: 1, hz: 293.66, startSmp: 24000, endSmp: 48000, dynamic: 0, pressurePa: 820 },
        { rowIdx: 2, hz: 329.63, startSmp: 48000, endSmp: 72000, dynamic: 0, pressurePa: 820 },
      ],
      endSmp: 72000,
    };

    const strictRes = compileArrangement(roll, {
      clipId: 'strict-test',
      speakerId: 'spk1',
      speaker: 'JD2',
      bpm: 90,
      tonic: 'C3',
      referenceHz: 165,
      leadEnabled: true,
      leadMs: 45,
      biasMs: 0,
      dampingRate: 60,
      vibrato: true,
    });
    expect(strictRes.issue).toContain('浔');

    const visualRes = compileArrangement(roll, {
      clipId: 'visual-test',
      speakerId: 'spk1',
      speaker: 'JD2',
      bpm: 90,
      tonic: 'C3',
      referenceHz: 165,
      leadEnabled: true,
      leadMs: 45,
      biasMs: 0,
      dampingRate: 60,
      vibrato: true,
      allowMissingIpaPlaceholder: true,
    });
    expect(visualRes.issue).toBeUndefined();
    expect(visualRes.clip?.syllable_order).toHaveLength(3);
    const syl1 = visualRes.clip!.syllables[visualRes.clip!.syllable_order[0]];
    const syl2 = visualRes.clip!.syllables[visualRes.clip!.syllable_order[1]];
    expect(syl1.text).toBe('浔');
    expect(syl1.end_smp).toBeGreaterThan(syl1.start_smp);
    expect(syl2.text).toBe('阳');
    expect(syl2.segments.length).toBeGreaterThanOrEqual(2);
  });

  it('looks up homophones in active dialect/historical/custom dictionaries and reports misses clearly', async () => {
    const shHit = await lookupHomophoneReadingsInDictionary('寻', 'builtin:dia-wuu-sh', {
      speaker: 'JD2',
      primaryLang: 'zh',
    });
    expect(shHit.ok).toBe(true);
    expect(shHit.queryChar).toBe('寻');
    expect(shHit.readings.length).toBeGreaterThan(0);

    const shMiss = await lookupHomophoneReadingsInDictionary('浔', 'builtin:dia-wuu-sh', {
      speaker: 'JD2',
      primaryLang: 'zh',
    });
    expect(shMiss.ok).toBe(false);
    expect(shMiss.message).toContain('未收录');
    expect(shMiss.message).toContain('浔');

    const nanHit = await lookupHomophoneReadingsInDictionary('寻', 'builtin:dia-nan-tw', {
      speaker: 'JD2',
      primaryLang: 'zh',
    });
    expect(nanHit.ok).toBe(true);
    expect(nanHit.readings.length).toBeGreaterThan(0);

    const ocHit = await lookupHomophoneReadingsInDictionary('寻', 'builtin:ltc-schuessler-oc', {
      speaker: 'JD2',
      primaryLang: 'ltc',
    });
    expect(ocHit.ok).toBe(true);
    expect(ocHit.readings.length).toBeGreaterThan(0);

    const customDialect = saveDialect({
      name: `同音字测试方言-${Date.now()}`,
      base: 'nan',
      tones: [{ name: '阴平', chao: '44', pts: [18, 18, 18], checked: false }],
      sandhi: [],
      lexicon: [{ text: '寻', ipa: 'ɕim˨˦', note: '' }],
    });
    try {
      const diaHit = await lookupHomophoneReadingsInDictionary('寻', customDialect.id, {
        speaker: 'JD2',
        primaryLang: 'zh',
      });
      expect(diaHit.ok).toBe(true);
      expect(diaHit.readings).toContain('ɕim˨˦');
    } finally {
      deleteDialect(customDialect.id);
    }
  });

  it('applies missing-IPA fixes to single or all same empty rows while preserving musical state', () => {
    const baseRows: LyricRow[] = [
      {
        id: 'r1',
        char: '嘈',
        ipa: '',
        choices: [],
        score: '[1]/',
        restBefore: 0,
        vibratoCents: 30,
        marks: ['@rit'],
        unresolved: true,
      },
      {
        id: 'r2',
        char: '嘈',
        ipa: 'zɑɔ˩˧',
        choices: ['zɑɔ˩˧'],
        score: '[2]/',
        restBefore: 0,
      },
      {
        id: 'r3',
        char: '嘈',
        ipa: '',
        choices: [],
        score: '[3]/',
        restBefore: 0,
        unresolved: true,
      },
    ];

    const bad = applyMissingIpaFix(baseRows, 'r1', '   ');
    expect(bad.ok).toBe(false);

    const singleFix = applyMissingIpaFix(baseRows, 'r1', '[ɕin˨˧]', { applyAllSameChar: false });
    expect(singleFix.ok).toBe(true);
    if (singleFix.ok) {
      expect(singleFix.ipa).toBe('ɕin˨˧');
      expect(singleFix.updatedIds).toEqual(['r1']);
      expect(singleFix.rows[0].ipa).toBe('ɕin˨˧');
      expect(singleFix.rows[0].unresolved).toBeUndefined();
      expect(singleFix.rows[0].score).toBe('[1]/');
      expect(singleFix.rows[0].vibratoCents).toBe(30);
      expect(singleFix.rows[0].marks).toEqual(['@rit']);
      expect(singleFix.rows[2].ipa).toBe('');
    }

    const batchFix = applyMissingIpaFix(baseRows, 'r1', 'zɑɔ˨˧', { applyAllSameChar: true });
    expect(batchFix.ok).toBe(true);
    if (batchFix.ok) {
      expect(batchFix.updatedIds).toEqual(['r1', 'r3']);
      expect(batchFix.rows[0].ipa).toBe('zɑɔ˨˧');
      expect(batchFix.rows[1].ipa).toBe('zɑɔ˩˧');
      expect(batchFix.rows[2].ipa).toBe('zɑɔ˨˧');
      expect(batchFix.rows[2].unresolved).toBeUndefined();
    }
  });

  it('fills missing simplified chars from Traditional-only external MCPDict entries and cross-script homophones', async () => {
    const rawEntries = [
      makeUserLexiconEntry({ word: '間', language: 'ipa', ipaPhones: ['tɕ', 'i', 'ɛ', 'n'], ipaJoined: 'tɕiɛn˥˥' }),
      makeUserLexiconEntry({ word: '絕', language: 'ipa', ipaPhones: ['tɕ', 'y', 'ɛ'], ipaJoined: 'tɕyɛ˧˥' }),
      makeUserLexiconEntry({ word: '顏', language: 'ipa', ipaPhones: ['i', 'ɛ', 'n'], ipaJoined: 'iɛn˧˥' }),
      makeUserLexiconEntry({ word: '妝', language: 'ipa', ipaPhones: ['ʈʂ', 'u', 'ɑ', 'ŋ'], ipaJoined: 'ʈʂuɑŋ˥˥' }),
    ].filter((e): e is NonNullable<typeof e> => e !== null);

    const book = importUserLexiconBook({
      name: '天津话测试本',
      baseDictionaryId: 'external:mcpdict',
      sourceMeta: {
        provider: 'mcpdict',
        pinned: true,
        langId: 'cmn-tj-test',
        langName: '天津话',
      },
      entries: Object.fromEntries(rawEntries.map((entry) => [entry.key, entry])),
    });
    expect(book).not.toBeNull();
    if (!book) return;

    try {
      const rows = await analyzeLyrics('间绝颜妆捻', book.id, 'JD2', false, { singing: true });
      expect(rows.map((r) => r.char)).toEqual(['间', '绝', '颜', '妆', '捻']);
      expect(rows[0].ipa).toBe('tɕiɛn˥˥');
      expect(rows[0].unresolved).toBeFalsy();
      expect(rows[1].ipa).toBe('tɕyɛ˧˥');
      expect(rows[2].ipa).toBe('iɛn˧˥');
      expect(rows[3].ipa).toBe('ʈʂuɑŋ˥˥');
      expect(rows[4].unresolved).toBe(true);

      const summary = collectMissingIpaSummary(rows);
      expect(summary.groups.map((g) => g.char)).toEqual(['捻']);

      const homophone = await lookupHomophoneReadingsInDictionary('间', book.id, { speaker: 'JD2' });
      expect(homophone.ok).toBe(true);
      expect(homophone.readings).toContain('tɕiɛn˥˥');
    } finally {
      deleteUserLexiconBook(book.id);
    }
  });
});
