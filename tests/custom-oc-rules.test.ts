import { describe, expect, it } from 'vitest';
import { lookupHistoricalCharDetails } from '@vocalcut/g2p';
import {
  compileCustomOcRuleLexicon,
  createCustomOcTemplate,
  CUSTOM_OC_CLEAN_ROOM_BASE,
  CUSTOM_OC_RULE_DISCLAIMER,
  previewCustomOcRules,
  sanitizeCustomOcRuleProfile,
  type CustomOcTemplateId,
} from '../src/data/custom-oc-rules';
import { directiveToBracketLanguageTag, resolveBracketDirective } from '../src/data/dictionary-registry';
import { isDictionaryIpa } from '../src/data/pronunciation-dictionaries';
import { createUserLexiconBook, dictionaryPrefs, importUserLexiconJson, updateUserLexiconBookRules, userLexiconBooks } from '../src/data/user-lexicon';
import { resolveArrangerDictionary } from '../src/components/studio/arranger-dictionaries';

describe('Custom Rule-Based Old Chinese Generator (clean-room expansion)', () => {
  it('compiles all 3 starting templates into 21k-char valid IPA lexicons from CC0+Apache-2.0 metadata', async () => {
    const templates: CustomOcTemplateId[] = ['wangli-1985', 'lifangkuei-1971', 'six-vowel-teaching'];
    for (const tpl of templates) {
      const profile = createCustomOcTemplate(tpl);
      expect(profile.cleanRoomBase).toBe(CUSTOM_OC_CLEAN_ROOM_BASE);
      expect(profile.disclaimer).toBe(CUSTOM_OC_RULE_DISCLAIMER);

      const preview = previewCustomOcRules(profile);
      expect(preview).toHaveLength(16);
      expect(preview.every((p) => p.ipa !== '?' && isDictionaryIpa(p.ipa))).toBe(true);

      const lex = await compileCustomOcRuleLexicon(profile);
      expect(lex.chars.size).toBeGreaterThan(20000);
      for (const ch of ['关', '月', '雪', '天', '人', '山', '水', '火', '上', '以', '来', '端', '丹', '亂', '爛']) {
        const readings = lookupHistoricalCharDetails(ch, lex);
        expect(readings.length, `${tpl}:${ch}`).toBeGreaterThan(0);
        for (const r of readings) {
          expect(isDictionaryIpa(r.ipa), `${tpl}:${ch}:${r.ipa}`).toBe(true);
        }
      }
    }

    // Specific phonological distinctions: 段 15 月部 entering & LFK *u medial
    const lfkLex = await compileCustomOcRuleLexicon(createCustomOcTemplate('lifangkuei-1971'));
    expect(lookupHistoricalCharDetails('月', lfkLex).map((r) => r.ipa)).toContain('ŋʷjat̚');
    expect(lookupHistoricalCharDetails('雪', lfkLex).map((r) => r.ipa)).toContain('sjuat̚');
    expect(lookupHistoricalCharDetails('端', lfkLex).map((r) => r.ipa)).toContain('tuan');
    expect(lookupHistoricalCharDetails('丹', lfkLex).map((r) => r.ipa)).toContain('tan');
    expect(lookupHistoricalCharDetails('亂', lfkLex).map((r) => r.ipa)).toContain('luanh');
    expect(lookupHistoricalCharDetails('爛', lfkLex).map((r) => r.ipa)).toContain('lanh');
  }, 20000);

  it('recomputes target rhyme group live on rule edits and routes custom-oc-rules as ltc in Arranger & brackets', async () => {
    const rules = createCustomOcTemplate('six-vowel-teaching');
    const clean = sanitizeCustomOcRuleProfile(JSON.parse(JSON.stringify(rules)));
    expect(clean).not.toBeNull();

    // Edit 月 group rhyme vowel dynamically
    clean!.rhymeGroups['月'] = 'ɛt';
    const editedLex = await compileCustomOcRuleLexicon(clean!);
    expect(lookupHistoricalCharDetails('月', editedLex).some((r) => r.ipa.includes('ɛt̚'))).toBe(true);
    expect(lookupHistoricalCharDetails('雪', editedLex).some((r) => r.ipa.includes('ɛt̚'))).toBe(true);

    // Store compact rule profile on personal book & verify Arranger/Registry routing
    const bookId = createUserLexiconBook('Test Custom OC Rules', undefined, 'custom-oc-rules', false);
    expect(bookId).not.toBeNull();
    expect(updateUserLexiconBookRules(bookId!, clean!)).toBe(true);
    const savedBook = userLexiconBooks.value.find((b) => b.id === bookId);
    expect(savedBook?.customOcRules?.rhymeGroups['月']).toBe('ɛt');

    const resolvedArr = resolveArrangerDictionary(bookId!);
    expect(resolvedArr.impliedPrimaryLang).toBe('ltc');
    expect(resolvedArr.historicalScheme).toBeNull();

    // Copying inherits customOcRules cleanly
    const copyId = createUserLexiconBook('Test Custom OC Rules Copy', bookId!, undefined, false);
    const copiedBook = userLexiconBooks.value.find((b) => b.id === copyId);
    expect(copiedBook?.customOcRules?.rhymeGroups['月']).toBe('ɛt');
    expect(directiveToBracketLanguageTag(resolveBracketDirective('【中古】'))).toBe('ltc');

    // Importing a standalone external:ltc dictionary must NOT hijack general activeBookId
    const prevActiveBookId = dictionaryPrefs.value.activeBookId;
    const extImported = importUserLexiconJson(JSON.stringify({
      name: 'Isolated External OC Book',
      baseDictionaryId: 'external:ltc',
      externalNotice: 'local only',
      entries: {},
    }));
    expect(extImported).not.toBeNull();
    expect(dictionaryPrefs.value.activeBookId).toBe(prevActiveBookId);

    // Reject empty initial or rhymeGroup strings during sanitization
    const emptyInitRules = createCustomOcTemplate('wangli-1985');
    emptyInitRules.initials['幫'] = '   ';
    expect(sanitizeCustomOcRuleProfile(emptyInitRules)).toBeNull();

    const emptyRhymeRules = createCustomOcTemplate('wangli-1985');
    emptyRhymeRules.rhymeGroups['月'] = '';
    expect(sanitizeCustomOcRuleProfile(emptyRhymeRules)).toBeNull();
  });
});
