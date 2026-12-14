import { strToU8, zipSync } from 'fflate';
import { describe, expect, it } from 'vitest';
import { loadTraditionalToVariantsMap, reviewText } from '@vocalcut/g2p';
import {
  convertStarostinOcToIpa,
  convertZhengzhangOcToIpa,
  HISTORICAL_BYOD_NOTICE,
  parseCldfZipBytes,
  parseHistoricalTable,
  parsePastedHistoricalText,
  parseRimeDictYaml,
  validatePublicHttpsUrl,
} from '../src/data/historical-import';
import { personalEntryForReading } from '../src/data/pronunciation-dictionaries';
import {
  buildPersonalG2pMap,
  createUserLexiconBook,
  importUserLexiconJson,
  userLexiconBooks,
} from '../src/data/user-lexicon';

describe('Universal Old Chinese importer (100% synthetic fixtures)', () => {
  it('applies Senior Phonologist safeguards for Zhengzhang and Starostin notations', () => {
    // Zhengzhang: conditional initial q->ʔ ONLY when -q coda present & no explicit ʔ in corpus
    expect(convertZhengzhangOcToIpa('*qaq', { tableHasCodaQ: true, tableHasGlottalStop: false })).toBe('ʔaʔ');
    expect(convertZhengzhangOcToIpa('*qaaq', { tableHasCodaQ: true, tableHasGlottalStop: true })).toBe('qaːʔ');
    // Onset-only voiceless sonorants never corrupt coda ŋh
    expect(convertZhengzhangOcToIpa('*hlap')).toBe('l̥ap̚');
    expect(convertZhengzhangOcToIpa('*ŋhə')).toBe('ŋ̥ə');
    expect(convertZhengzhangOcToIpa('*taŋh')).toBe('taŋh');
    expect(convertZhengzhangOcToIpa('*kwɯɯŋs')).toBe('kʷɯːŋs');

    // Starostin: lateral affricates ƛ/λ, precomposed ǟ/ä/č/š/ā before accent strip, word-initial ʕ preserved
    expect(convertStarostinOcToIpa('*ƛhám')).toBe('t͡ɬʰam');
    expect(convertStarostinOcToIpa('*λə̄k')).toBe('d͡ɮəːk̚');
    expect(convertStarostinOcToIpa('*ǟk')).toBe('æːk̚');
    expect(convertStarostinOcToIpa('*čhāk')).toBe('t͡ʃʰaːk̚');
    expect(convertStarostinOcToIpa('*ʕər')).toBe('ʕər');
    expect(convertStarostinOcToIpa('*kʕa')).toBe('kˤa');
  });

  it('expands Traditional -> Simplified one-way, merges 發/髮 into altIpas, and preserves explicit headwords', async () => {
    const tradToVariants = await loadTraditionalToVariantsMap();
    expect(tradToVariants.get('關')).toContain('关');
    // One-way only: 乾 maps to 干, never back-projects onto 幹
    expect(tradToVariants.get('乾')).toContain('干');
    expect(tradToVariants.get('乾') ?? []).not.toContain('幹');

    const parsed = parseHistoricalTable(
      [
        ['zi', 'OC', 'gloss'],
        ['關', '*kˤap', 'synthetic gate'],
        ['發', '*pat', 'synthetic shoot'],
        ['髮', '*pot', 'synthetic hair'],
        ['後', '*ɡoʔ', 'synthetic behind'],
        ['后', '*ɡˤos', 'explicit sovereign'],
        ['乾', '*kan', 'synthetic dry'],
      ],
      {
        preset: 'baxter-sagart',
        expandTradVariants: true,
        tradToVariants,
      },
    );

    const byWord = new Map(parsed.entries.map((e) => [e.word, e]));
    // 關 expanded to 关
    expect(byWord.get('关')?.ipaJoined).toBe('kˤap̚');
    // 發 + 髮 merged into 发 with altIpas
    const faEntry = byWord.get('发');
    expect(faEntry?.ipaJoined).toBe('pat̚');
    expect(faEntry?.altIpas).toEqual(['pot̚']);
    // Explicit 后 in table is never overwritten by 後
    expect(byWord.get('后')?.ipaJoined).toBe('ɡˤos');
    // Unidirectional 乾 -> 干 without touching 幹
    expect(byWord.get('干')?.ipaJoined).toBe('kan');
    expect(byWord.has('幹')).toBe(false);
    // Preserve mandatory copyright notice
    expect(parsed.externalNotice).toContain(HISTORICAL_BYOD_NOTICE);

    // Multi-reading altIpas flow through personalEntryForReading, buildPersonalG2pMap, and reviewText
    const updatedFa = personalEntryForReading('发', 'ltc', 'pˤat̚', {}, faEntry);
    expect(updatedFa?.altIpas).toEqual(['pot̚']);
    const imported = importUserLexiconJson(JSON.stringify({
      name: 'Synthetic Universal OC',
      baseDictionaryId: 'external:ltc',
      externalNotice: parsed.externalNotice,
      entries: Object.fromEntries(parsed.entries.map((e) => [e.key, e])),
    }));
    expect(imported).not.toBeNull();
    const g2pMap = buildPersonalG2pMap('UntPhesoca宽', imported!.id, true, new Set(['ltc']));
    expect(g2pMap.get('发')).toEqual(['pat̚', 'pot̚']);

    const rows = reviewText('关发', 'UntPhesoca宽', new Map(), new Map(), undefined, {
      initialLanguageTag: 'ltc',
      personalByLang: { ltc: g2pMap },
    });
    expect(rows[1]?.choices).toEqual(['pat̚', 'pot̚']);

    // Copying preserves externalNotice
    const copyId = createUserLexiconBook('Synthetic Universal OC Copy', imported!.id);
    const copied = userLexiconBooks.value.find((b) => b.id === copyId);
    expect(copied?.externalNotice).toBe(parsed.externalNotice);
  });

  it('parses Rime .dict.yaml, CLDF .zip, clipboard loose text, and patches unknown symbols', () => {
    const rimeYaml = `# Rime dictionary
# License: CC BY 4.0 Synthetic Author
---
name: synthetic_oc
version: "0.1"
...
甲\t*kˤap\t100
__proto__\t*bad\t1
`;
    const rimeParsed = parseRimeDictYaml(rimeYaml);
    expect(rimeParsed.detectedLicense).toContain('CC BY 4.0');
    expect(rimeParsed.rows.slice(1)).toEqual([['甲', '*kˤap', '100']]);

    // Synthetic CLDF .zip
    const cldfZip = zipSync({
      'cldf-metadata.json': strToU8(JSON.stringify({
        'dc:title': 'Synthetic CLDF Test',
        'dc:license': 'CC-BY-4.0',
      })),
      'parameters.csv': strToU8('ID,Name\np1,甲 (test)\n'),
      'forms.csv': strToU8('ID,Language_ID,Parameter_ID,Form\nf1,Old_Chinese,p1,*mˤa-k\nf2,Modern,p1,ma1\n'),
    });
    const cldfParsed = parseCldfZipBytes(cldfZip);
    expect(cldfParsed.detectedLicense).toContain('CC-BY-4.0');
    expect(cldfParsed.languages).toEqual(['Old_Chinese', 'Modern']);
    expect(cldfParsed.defaultLanguageId).toBe('Old_Chinese');

    // Clipboard loose text preserves bracketed codas like *kˤro[n]
    const loose = parsePastedHistoricalText('關 *kˤro[n] 雎(*tsʰa)');
    expect(loose.rows.slice(1)).toEqual([
      ['關', '*kˤro[n]'],
      ['雎', '*tsʰa'],
    ]);

    // Unknown-symbol patch table rescues failed token cleanly
    const failed = parseHistoricalTable([['zi', 'OC'], ['甲', '*Rˤap']], { preset: 'baxter-sagart' });
    expect(failed.entries).toHaveLength(0);
    expect(failed.unknownSymbols[0]?.symbol).toBe('R');

    const patched = parseHistoricalTable(
      [['zi', 'OC'], ['甲', '*Rˤap']],
      { preset: 'baxter-sagart', customSymbolMap: { R: 'r' } },
    );
    expect(patched.entries[0]?.ipaJoined).toBe('rˤap̚');
    expect(patched.unknownSymbols).toHaveLength(0);
  });

  it('strictly blocks non-HTTPS, credentials, ports, localhost, internal suffixes, and all bare IPs in BYO-URL validator', () => {
    const blocked = [
      'http://example.com/a.tsv',
      'https://user:pass@example.com/a.tsv',
      'https://example.com:8443/a.tsv',
      'https://localhost/a.tsv',
      'https://api.local/a.tsv',
      'https://db.internal/a.tsv',
      'https://127.0.0.1/a.tsv',
      'https://0177.0.0.1/a.tsv',
      'https://2130706433/a.tsv',
      'https://[::1]/a.tsv',
      'https://[::ffff:127.0.0.1]/a.tsv',
      'https://169.254.169.254/latest',
      'https://10.0.0.1/a.tsv',
      'https://192.168.1.5/a.tsv',
    ];
    for (const url of blocked) {
      expect(validatePublicHttpsUrl(url).ok, url).toBe(false);
    }

    const allowed = [
      'https://raw.githubusercontent.com/org/repo/main/table.tsv',
      'https://zenodo.org/records/123456/files/cldf.zip',
    ];
    for (const url of allowed) {
      expect(validatePublicHttpsUrl(url).ok, url).toBe(true);
    }
  });
});
