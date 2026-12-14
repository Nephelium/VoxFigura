import { zipSync, strToU8 } from 'fflate';
import { describe, expect, it } from 'vitest';
import { reviewText } from '@vocalcut/g2p';
import {
  BAXTER_SAGART_EXTERNAL_NOTICE,
  convertBaxterSagartOcToIpa,
  isBaxterSagartTableHeader,
  parseBaxterSagartTable,
  readXlsxRows,
} from '../src/data/historical-import';
import {
  directiveToBracketLanguageTag,
  findManagedDictionary,
  resolveBracketDirective,
  routedLanguageDictionaryId,
} from '../src/data/dictionary-registry';
import {
  buildPersonalG2pMap,
  createUserLexiconBook,
  exportUserLexiconJson,
  importUserLexiconJson,
  updateDictionaryPrefs,
  userLexiconBooks,
} from '../src/data/user-lexicon';

function buildSyntheticXlsx(): Uint8Array {
  const sharedStringsXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<sst xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" count="7" uniqueCount="7">
  <si><t>zi</t></si>
  <si><t>MC</t></si>
  <si><t>OC</t></si>
  <si><t>gloss</t></si>
  <si><t>甲</t><rPh sb="0" eb="1"><t>jia</t></rPh></si>
  <si><t>*k-rˤak &amp; test</t></si>
  <si><t>*m-ɢʷˤrə-p</t></si>
</sst>`;

  const sheetXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
  <sheetData>
    <row r="1">
      <c r="A1" t="s"><v>0</v></c>
      <c r="B1" t="s"><v>1</v></c>
      <c r="C1" t="s"><v>2</v></c>
      <c r="D1" t="s"><v>3</v></c>
    </row>
    <row r="2">
      <c r="A2" t="s"><v>4</v></c>
      <c r="B2" t="inlineStr"><is><t>kæk</t></is></c>
      <c r="C2" t="s"><v>6</v></c>
      <c r="D2" t="str"><v>synthetic token &lt;1&gt;</v></c>
    </row>
    <row r="3">
      <c r="A3" t="inlineStr"><is><t>乙</t></is></c>
      <c r="C3" t="inlineStr"><is><t>*N-qʰᴀ-ʔ; *C.Gˤə-t</t></is></c>
      <c r="D3" t="inlineStr"><is><t>synthetic polyphonic</t></is></c>
    </row>
    <row r="4">
      <c r="A4" t="inlineStr"><is><t>丙</t></is></c>
      <c r="C4" t="inlineStr"><is><t>BAD_RAW_999</t></is></c>
    </row>
  </sheetData>
</worksheet>`;

  return zipSync({
    'xl/sharedStrings.xml': strToU8(sharedStringsXml),
    'xl/worksheets/sheet1.xml': strToU8(sheetXml),
  });
}

describe('Baxter-Sagart BYOD pure client-side importer (synthetic fixture)', () => {
  it('parses synthetic .xlsx sharedStrings, inlineStr, sparse columns, and XML entities', () => {
    const bytes = buildSyntheticXlsx();
    const rows = readXlsxRows(bytes);
    expect(rows[0]).toEqual(['zi', 'MC', 'OC', 'gloss']);
    expect(rows[1]).toEqual(['甲', 'kæk', '*m-ɢʷˤrə-p', 'synthetic token <1>']);
    // Sparse cell B3 skipped cleanly while aligning C3/D3
    expect(rows[2]).toEqual(['乙', '', '*N-qʰᴀ-ʔ; *C.Gˤə-t', 'synthetic polyphonic']);
    expect(isBaxterSagartTableHeader(rows[0])).toBe(true);
    expect(isBaxterSagartTableHeader(['word', 'ipa'])).toBe(false);
  });

  it('converts synthetic BS ASCII/Unicode reconstructions into valid VoxFigura IPA and rejects invalid forms', () => {
    expect(convertBaxterSagartOcToIpa('*Gˤak')).toBe('ɢˤak̚');
    expect(convertBaxterSagartOcToIpa('*gˤak')).toBe('ɡˤak̚');
    expect(convertBaxterSagartOcToIpa('*C.pʰᴀ-t')).toBe('pʰat̚');
    expect(convertBaxterSagartOcToIpa('*kʷˤə-t-s')).toBe('kʷˤəts');
    expect(convertBaxterSagartOcToIpa('*kˤə-ʔ')).toBe('kˤəʔ');
    // Homorganic N- assimilation across labial / coronal / velar / uvular
    expect(convertBaxterSagartOcToIpa('*N-pˤa')).toBe('mpˤa');
    expect(convertBaxterSagartOcToIpa('*N-tˤa')).toBe('ntˤa');
    expect(convertBaxterSagartOcToIpa('*N-kˤa')).toBe('ŋkˤa');
    expect(convertBaxterSagartOcToIpa('*N-qʰa')).toBe('ɴqʰa');
    expect(convertBaxterSagartOcToIpa('*m-ɢʷˤrə-p')).toBe('mɢʷˤrəp̚');
    expect(convertBaxterSagartOcToIpa('*[t]→←+a-k')).toBe('tak̚');
    expect(convertBaxterSagartOcToIpa('*Cə.tˤa')).toBe('tˤa');
    // Unconvertible or vowelless ASCII tokens return null cleanly
    expect(convertBaxterSagartOcToIpa('k')).toBeNull();
    expect(convertBaxterSagartOcToIpa('UNRESOLVED_X')).toBeNull();
    expect(convertBaxterSagartOcToIpa('')).toBeNull();
  });

  it('builds deduplicated ltc lexicon entries, handles [t,k] bracket options, preserves externalNotice on copy/round-trip, and stays external:ltc when set default', () => {
    const bracketTable = parseBaxterSagartTable([
      ['zi', 'OC', 'gloss'],
      ['丙', '*[t,k]ˤra (or *kˤra)', 'bracket alternative'],
    ]);
    expect(bracketTable.entries[0]?.ipaJoined).toBe('tˤra');
    expect(bracketTable.entries.some((e) => e.ipaJoined === 't')).toBe(false);

    const rows = readXlsxRows(buildSyntheticXlsx());
    const parsed = parseBaxterSagartTable(rows);
    expect(parsed.rowsScanned).toBe(3);
    expect(parsed.skippedRows).toBe(1);
    expect(parsed.entries.map((e) => e.word)).toEqual(['甲', '乙']);
    expect(parsed.entries[0]?.language).toBe('ltc');
    expect(parsed.entries[0]?.ipaJoined).toBe('mɢʷˤrəp̚');
    expect(parsed.entries[1]?.ipaJoined).toBe('ɴqʰaʔ');
    expect(parsed.entries[1]?.altIpas).toEqual(['ɢˤət̚']);
    expect(parsed.entries[1]?.note).toContain('多音(2)：ɴqʰaʔ / ɢˤət̚');

    const imported = importUserLexiconJson(JSON.stringify({
      name: 'Synthetic BS Fixture Book',
      baseDictionaryId: 'external:ltc',
      externalNotice: BAXTER_SAGART_EXTERNAL_NOTICE,
      callAliases: ['白一平', 'bs2014'],
      entries: Object.fromEntries(parsed.entries.map((e) => [e.key, e])),
    }));
    expect(imported).not.toBeNull();
    expect(imported?.externalNotice).toBe(BAXTER_SAGART_EXTERNAL_NOTICE);

    // Copying preserves externalNotice and baseDictionaryId
    const copyId = createUserLexiconBook('Synthetic BS Copy', imported!.id);
    expect(copyId).not.toBeNull();
    const copiedBook = userLexiconBooks.value.find((b) => b.id === copyId);
    expect(copiedBook?.baseDictionaryId).toBe('external:ltc');
    expect(copiedBook?.externalNotice).toBe(BAXTER_SAGART_EXTERNAL_NOTICE);

    // Setting imported book as default ltcDictionaryId routes 【中古】 without falling back to unt or Mandarin
    updateDictionaryPrefs({ ltcDictionaryId: imported!.id });
    expect(routedLanguageDictionaryId('ltc')).toBe(imported!.id);
    const managed = findManagedDictionary(imported!.id);
    expect(managed?.book?.baseDictionaryId).toBe('external:ltc');
    const dir = resolveBracketDirective('【中古】');
    expect(directiveToBracketLanguageTag(dir)).toBe('ltc');
    const externalRows = reviewText('甲丁', 'UntPhesoca宽', new Map(), new Map(), undefined, {
      initialLanguageTag: directiveToBracketLanguageTag(dir),
      ltcLexicon: undefined,
      personalByLang: { ltc: buildPersonalG2pMap('UntPhesoca宽', imported!.id, true, new Set(['ltc'])) },
    });
    expect(externalRows.map((r) => r.ipa)).toEqual(['mɢʷˤrəp̚', '']);
    expect(externalRows[1]?.language).toBe('ltc');
    expect(externalRows[1]?.missingInLexicon).toBe(true);

    const exported = JSON.parse(exportUserLexiconJson(imported!.id)) as {
      book?: { externalNotice?: string; baseDictionaryId?: string };
    };
    expect(exported.book?.externalNotice).toBe(BAXTER_SAGART_EXTERNAL_NOTICE);
    expect(exported.book?.baseDictionaryId).toBe('external:ltc');
  });
});
