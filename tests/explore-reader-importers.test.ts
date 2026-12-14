import { strToU8, zipSync } from 'fflate';
import { describe, expect, it } from 'vitest';
import {
  assertSafeXmlContent,
  decodeTextWithFallback,
  detectCandidateIpaColumns,
  detectIpaColumns,
  isOle2Binary,
  markdownToSafeHtml,
  parseCsvTsvBytes,
  parseDocxBytes,
  parseXlsxBytes,
} from '@/components/explore/document-importers';
import { isDirectMarkIpa, normalizeSourceIpa, validIpa } from '@/components/explore/explore-content';
import {
  buildCuratedExploreDocuments,
  CURATED_NARROW_IPA_DEMO_ID,
  CURATED_TOUR_FRENCH_IPA,
  CURATED_TOUR_VOQS_IPA,
  CURATED_WORLD_LANGUAGES_DEMO_ID,
} from '@/components/explore/curated-showcase';
import { buildSourcePronunciation } from '@/components/explore/source-pronunciation';
import {
  applyFreehandF0Stroke,
  extractEditableF0Points,
  extractExploreVoqsRegions,
  flattenExplorePhones,
  isExploreSampleVoiced,
  resizeClipPhoneDurationMs,
  sampleClipF0Curve,
  scaleClipDurationFactor,
  setClipF0Points,
  transposeClipF0Semitones,
} from '@/components/explore/prosody-edit-helpers';
import { rankMediaWikiHits, validatePublicHttpsUrl } from '@/components/explore/wiki-search';
import { speechPhoneDurations } from '@/data/speech-timing';
// @ts-expect-error The Node proxy server modules ship as untyped ESM.
import { isForbiddenIpAddress, validatePublicExploreUrl } from '../server/explore-fetch.mjs';

describe('Phonetic Explore multi-format importers & security guards', () => {
  it('parses minimal valid .docx archive with headings, IPA paragraphs, table, and footnotes', () => {
    const docXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
      <w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
        <w:body>
          <w:p><w:pPr><w:pStyle w:val="Heading1"/></w:pPr><w:r><w:t>方言声母考察</w:t></w:r></w:p>
          <w:p><w:r><w:t>普通话「算」严式记作 [swan⁵¹]，英式 swan 读 [swɒn]。</w:t></w:r></w:p>
          <w:tbl><w:tr><w:tc><w:p><w:r><w:t>七</w:t></w:r></w:p></w:tc><w:tc><w:p><w:r><w:t>[tɕʰi⁵⁵]</w:t></w:r></w:p></w:tc></w:tr></w:tbl>
        </w:body>
      </w:document>`;
    const footnotesXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
      <w:footnotes xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
        <w:footnote w:id="1"><w:p><w:r><w:t>实测录音见附录。</w:t></w:r></w:p></w:footnote>
      </w:footnotes>`;
    const bytes = zipSync({
      'word/document.xml': strToU8(docXml),
      'word/footnotes.xml': strToU8(footnotesXml),
    });

    const doc = parseDocxBytes(bytes, 'dialect-notes.docx');
    expect(doc.title).toBe('dialect-notes');
    expect(doc.format).toBe('article');
    expect(doc.html).toContain('<h2>方言声母考察</h2>');
    expect(doc.html).toContain('[swan⁵¹]');
    expect(doc.html).toContain('<table>');
    expect(doc.html).toContain('实测录音见附录');
  });

  it('parses multi-sheet .xlsx workbook and auto-detects bare IPA columns', () => {
    const workbookXml = `<?xml version="1.0" encoding="UTF-8"?>
      <workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
        <sheets>
          <sheet name="方言词汇" sheetId="1" r:id="rId1"/>
          <sheet name="元音对照" sheetId="2" r:id="rId2"/>
        </sheets>
      </workbook>`;
    const relsXml = `<?xml version="1.0" encoding="UTF-8"?>
      <Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
        <Relationship Id="rId1" Target="worksheets/sheet1.xml"/>
        <Relationship Id="rId2" Target="worksheets/sheet2.xml"/>
      </Relationships>`;
    const sharedStringsXml = `<?xml version="1.0" encoding="UTF-8"?>
      <sst xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
        <si><t>词目</t></si>
        <si><t>严式音标</t></si>
        <si><t>普通话备注</t></si>
        <si><t>tʂʰwən⁵⁵</t></si>
        <si><t>swan⁵¹</t></si>
        <si><t>tɕʰi⁵⁵</t></si>
      </sst>`;
    const sheet1Xml = `<?xml version="1.0" encoding="UTF-8"?>
      <worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
        <sheetData>
          <row r="1"><c r="A1" t="s"><v>0</v></c><c r="B1" t="s"><v>1</v></c><c r="C1" t="s"><v>2</v></c></row>
          <row r="2"><c r="A2" t="inlineStr"><is><t>春</t></is></c><c r="B2" t="s"><v>3</v></c><c r="C2" t="inlineStr"><is><t>合口卷舌</t></is></c></row>
          <row r="3"><c r="A3" t="inlineStr"><is><t>算</t></is></c><c r="B3" t="s"><v>4</v></c><c r="C3" t="inlineStr"><is><t>全降调</t></is></c></row>
          <row r="4"><c r="A4" t="inlineStr"><is><t>七</t></is></c><c r="B4" t="s"><v>5</v></c><c r="C4" t="inlineStr"><is><t>送气龈腭</t></is></c></row>
        </sheetData>
      </worksheet>`;
    const sheet2Xml = `<?xml version="1.0" encoding="UTF-8"?>
      <worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
        <sheetData>
          <row r="1"><c r="A1" t="inlineStr"><is><t>音类</t></is></c><c r="B1" t="inlineStr"><is><t>IPA</t></is></c></row>
          <row r="2"><c r="A2" t="inlineStr"><is><t>前高不圆唇</t></is></c><c r="B2" t="inlineStr"><is><t>i</t></is></c></row>
        </sheetData>
      </worksheet>`;

    const bytes = zipSync({
      'xl/workbook.xml': strToU8(workbookXml),
      'xl/_rels/workbook.xml.rels': strToU8(relsXml),
      'xl/sharedStrings.xml': strToU8(sharedStringsXml),
      'xl/worksheets/sheet1.xml': strToU8(sheet1Xml),
      'xl/worksheets/sheet2.xml': strToU8(sheet2Xml),
    });

    const doc = parseXlsxBytes(bytes, 'survey.xlsx');
    expect(doc.format).toBe('table');
    expect(doc.sheets).toHaveLength(2);
    expect(doc.sheets?.[0].name).toBe('方言词汇');
    expect(doc.sheets?.[0].ipaColumnIndices).toContain(1);
    expect(doc.sheets?.[0].ipaColumnIndices).not.toContain(0);
    expect(doc.sheets?.[1].rows[0]).toEqual(['前高不圆唇', 'i']);
  });

  it('parses RFC-4180 CSV and handles non-UTF8 GBK/GB18030 fallback cleanly', () => {
    const csvUtf8 = 'word,ipa,note\n"春,风",tʂʰwən⁵⁵,"quote ""ok"""\n算,swan⁵¹,desc\n';
    const doc = parseCsvTsvBytes(strToU8(csvUtf8), 'sample.csv');
    expect(doc.sheets?.[0].rows[0]).toEqual(['春,风', 'tʂʰwən⁵⁵', 'quote "ok"']);
    expect(doc.sheets?.[0].ipaColumnIndices).toEqual([1]);

    // GB18030 encoded Chinese bytes (e.g. "语音") should decode without U+FFFD
    const gbkBytes = new Uint8Array([0xd3, 0xef, 0xd2, 0xf4]);
    expect(decodeTextWithFallback(gbkBytes)).toBe('语音');
  });

  it('preserves historical linguistics reconstruction asterisks like *kˤron in Markdown', () => {
    const md = '# 古音构拟\n\n上古 *kˤron 与 *bˤra 并列；普通 *斜体标注* 依然生效。';
    const html = markdownToSafeHtml(md);
    expect(html).toContain('<h2>古音构拟</h2>');
    expect(html).toContain('*kˤron');
    expect(html).toContain('*bˤra');
    expect(html).not.toContain('<em>kˤron');
    expect(html).toContain('<em>斜体标注</em>');
  });

  it('rejects OLE2 legacy .doc/.xls binary headers and XML DOCTYPE/ENTITY declarations', () => {
    const oleBytes = new Uint8Array([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1, 0x00, 0x00]);
    expect(isOle2Binary(oleBytes)).toBe(true);
    expect(() => parseDocxBytes(oleBytes, 'old.doc')).toThrow(/二进制 \.doc/);
    expect(() => parseXlsxBytes(oleBytes, 'old.xls')).toThrow(/二进制 \.xls/);
    expect(() => assertSafeXmlContent('<!DOCTYPE foo [<!ENTITY xxe "bad">]><root/>')).toThrow(/DOCTYPE|ENTITY/);
  });

  it('validates bare IPA tokens and heuristic IPA column detection', () => {
    expect(isDirectMarkIpa('tɕʰy̯ɛn³⁵')).toBe(true);
    expect(isDirectMarkIpa('tʂʰwən⁵⁵')).toBe(true);
    expect(validIpa('swan⁵¹')).toBe(true);
    expect(normalizeSourceIpa('si²⁴-³³ kan⁵⁵')).toBe('si³³ kan⁵⁵');

    const detected = detectIpaColumns(
      ['词目', '发音', '解释'],
      [
        ['算', 'swan⁵¹', '计算'],
        ['春', 'tʂʰwən⁵⁵', '春天'],
        ['爬', 'ba̤¹³', '爬行'],
      ],
    );
    expect(detected).toEqual([1]);

    // Extended IPA modifiers (ᵝ ᶿ ᵡ ᶣ ᵊ), modifier tone letters, Greek lookalikes, and historical asterisk
    expect(validIpa('o̞ hä jo̞ o̞ ɡo̞ zä i mä sɯ̥̈ᵝ')).toBe(true);
    expect(isDirectMarkIpa('[o̞ hä jo̞ o̞ ɡo̞ zä i mä sɯ̥̈ᵝ]')).toBe(true);
    expect(validIpa('tᶿa')).toBe(true);
    expect(validIpa('tᵡa')).toBe(true);
    expect(validIpa('kᶣa')).toBe(true);
    expect(validIpa('bᵊ')).toBe(true);
    expect(validIpa('ma꜀')).toBe(true);
    expect(validIpa('φa γa εa')).toBe(true);
    expect(normalizeSourceIpa('φa γa εa')).toBe('ɸa ɣa ɛa');
    expect(validIpa('*kˤron')).toBe(true);
    expect(normalizeSourceIpa('*kˤron')).toBe('kˤron');

    // Non-IPA brackets must still be rejected
    expect(validIpa('J')).toBe(false);
    expect(validIpa('PDF')).toBe(false);
    expect(validIpa('2024')).toBe(false);
    expect(validIpa('中文')).toBe(false);

    // Every single bracketed [...] example across all curated documents must validate cleanly
    const curatedDocs = buildCuratedExploreDocuments();
    for (const doc of curatedDocs) {
      const brackets = [...doc.plainText.matchAll(/\[([^\[\]\r\n]+)\]/g)].map((m) => m[1]);
      for (const token of brackets) {
        expect(validIpa(token), `curated doc ${doc.id} token [${token}]`).toBe(true);
      }
    }

    // Tour local examples exist in curated docs 1 and 4 and validate cleanly
    const doc1 = curatedDocs.find((d) => d.id === CURATED_NARROW_IPA_DEMO_ID);
    const doc4 = curatedDocs.find((d) => d.id === CURATED_WORLD_LANGUAGES_DEMO_ID);
    expect(doc1?.plainText).toContain(`[${CURATED_TOUR_VOQS_IPA}]`);
    expect(doc4?.plainText).toContain(`[${CURATED_TOUR_FRENCH_IPA}]`);
    expect(validIpa(CURATED_TOUR_VOQS_IPA)).toBe(true);
    expect(validIpa(CURATED_TOUR_FRENCH_IPA)).toBe(true);

    // Candidate IPA column toggle appears only on relevant columns, not word/language/note columns
    const tableDoc = curatedDocs.find((d) => d.id === 'curated:historical-dialect-table');
    const sheet = tableDoc?.sheets?.[0];
    expect(sheet).toBeDefined();
    expect(detectCandidateIpaColumns(sheet!.headers, sheet!.rows, sheet!.ipaColumnIndices)).toEqual([2]);

    for (const row of sheet!.rows) {
      expect(validIpa(row[2]), `curated table IPA cell ${row[2]}`).toBe(true);
    }
    const ocRow = sheet!.rows.find((r) => r[0] === '关（關）');
    expect(ocRow?.[2]).toBe('kˤron');
    expect(ocRow?.[3]).toContain('*kˤron');
    expect(ocRow?.[3]).not.toContain('二等');
    expect(speechPhoneDurations(['kˤ', 'r', 'o', 'n'])[1]).toBeGreaterThanOrEqual(180);
    expect(speechPhoneDurations(['a', 'r\u0306', 'a'])[1]).toBeLessThanOrEqual(45);
    expect(speechPhoneDurations(['a', 'r\u031e', 'a'])[1]).toBe(126);
    expect(sheet!.rows.some((r) => r[0].includes('看（上古拟音）') || r[0] === 'merci')).toBe(false);
    expect(doc4?.plainText).not.toContain('半波导');
    expect(doc4?.plainText).not.toContain('前中圆唇序列');
    for (const ipa of ['toŋ⁵³', 'tʰoŋ⁵³', 'do̤ŋ²³', 'sɹ̩³⁴', 'zɹ̩̤²³', 'pi⁴⁴', 'pĩ⁴⁴', 'tɕiaʔ³² pŋ̍³³', 'si³³ kan⁴⁴', 'e ø ɛ œ', 'paʁi']) {
      expect(validIpa(ipa), `updated curated IPA ${ipa}`).toBe(true);
    }

    expect(
      detectCandidateIpaColumns(
        ['Word', 'Col2', 'Col3', 'Note'],
        [
          ['swan', '中文说明', 'pa', 'note'],
          ['help', '解释二', 'ma', 'desc'],
          ['cat', '注释三', 'ta', 'info'],
          ['dog', '备注四', 'ka', 'text'],
        ],
        [],
      ),
    ).toEqual([2]);
  });

  it('enforces public HTTPS URL checks & SSRF IP guards cleanly', () => {
    expect(validatePublicHttpsUrl('https://zh.wiktionary.org/wiki/%E7%AE%97').ok).toBe(true);
    expect(validatePublicHttpsUrl('http://zh.wikipedia.org/').ok).toBe(false);
    expect(validatePublicHttpsUrl('https://user:pass@example.com/').ok).toBe(false);
    expect(validatePublicHttpsUrl('https://example.com:8443/').ok).toBe(false);
    expect(validatePublicHttpsUrl('https://127.0.0.1/').ok).toBe(false);
    expect(validatePublicHttpsUrl('https://169.254.169.254/latest').ok).toBe(false);
    expect(validatePublicHttpsUrl('https://100.64.0.1/').ok).toBe(false);

    expect(validatePublicExploreUrl('https://zh.wikipedia.org/wiki/IPA').ok).toBe(true);
    expect(validatePublicExploreUrl('http://127.0.0.1/').ok).toBe(false);
    expect(isForbiddenIpAddress('127.0.0.1')).toBe(true);
    expect(isForbiddenIpAddress('10.0.0.1')).toBe(true);
    expect(isForbiddenIpAddress('100.64.0.5')).toBe(true);
    expect(isForbiddenIpAddress('::1')).toBe(true);
    expect(isForbiddenIpAddress('fc00::1')).toBe(true);
    expect(isForbiddenIpAddress('::ffff:192.168.1.1')).toBe(true);
    expect(isForbiddenIpAddress('8.8.8.8')).toBe(false);
  });

  it('ranks MediaWiki search hits with standard lowercase lemma first and preserves ties', () => {
    const rawRows = [
      { pageid: 1, title: "can't help", snippet: 'idiom' },
      { pageid: 2, title: 'HELP', snippet: 'acronym' },
      { pageid: 3, title: 'help oneself', snippet: 'phrase' },
      { pageid: 4, title: 'Help', snippet: 'proper noun' },
      { pageid: 5, title: 'help', snippet: 'verb and noun /hɛlp/' },
    ];
    const ranked = rankMediaWikiHits(rawRows, 'help', 'en.wiktionary.org');
    expect(ranked.map((h) => h.title)).toEqual(['help', 'HELP', 'Help', 'help oneself', "can't help"]);
    expect(ranked[0].recommended).toBe(true);
    expect(ranked.slice(1).every((h) => !h.recommended)).toBe(true);

    // Non-exact prefix hits do not get recommended badge
    const prefixOnly = rankMediaWikiHits(
      [
        { pageid: 10, title: 'helpful', snippet: 'adj' },
        { pageid: 11, title: 'help out', snippet: 'phrasal' },
      ],
      'help',
      'en.wiktionary.org',
    );
    expect(prefixOnly.map((h) => h.title)).toEqual(['helpful', 'help out']);
    expect(prefixOnly[0].recommended).toBeUndefined();
  });
});

describe('Phonetic Explore audition prosody helpers', () => {
  it('enforces stop closure >=10ms / release >=1ms and rejects out-of-range duration without silent clamping', () => {
    const clip = buildSourcePronunciation('pʰa⁵⁵', 'JD2', 'voice-1', 165, 1);
    const flatBefore = flattenExplorePhones(clip);
    expect(flatBefore.length).toBeGreaterThanOrEqual(2);
    const stopIdx = flatBefore.findIndex((p) => Boolean(p.segment.stop_timing));
    expect(stopIdx).toBeGreaterThanOrEqual(0);

    // Out-of-range below minimum: must return error WITHOUT silently clamping
    const tooShort = resizeClipPhoneDurationMs(clip, stopIdx, 2);
    expect(tooShort.ok).toBe(false);
    if (!tooShort.ok) {
      expect(tooShort.error.code).toBe('out_of_range');
      expect(tooShort.error.allowed.min).toBeGreaterThanOrEqual(11);
    }

    // Valid resize shifts subsequent phone start/end cleanly
    const nextRes = resizeClipPhoneDurationMs(clip, 0, 180);
    expect(nextRes.ok).toBe(true);
    if (nextRes.ok) {
      const flatAfter = flattenExplorePhones(nextRes.clip);
      expect(flatAfter[0].durationMs).toBe(180);
      expect(flatAfter[1]?.segment.start_smp).toBeGreaterThanOrEqual(flatAfter[0].segment.end_smp);
    }
  });

  it('edits F0 pins monotonically, transposes semitones, and rejects out-of-range F0 without clamping', () => {
    const clip = buildSourcePronunciation('swan⁵¹', 'JD2', 'voice-1', 165, 1);
    const initialPts = extractEditableF0Points(clip, 165);
    expect(initialPts.length).toBeGreaterThanOrEqual(2);

    const invalidF0 = setClipF0Points(clip, [
      { t_smp: 0, f0_hz: 0 },
      { t_smp: clip.end_smp, f0_hz: 200 },
    ]);
    expect(invalidF0.ok).toBe(false);

    const updated = setClipF0Points(clip, [
      { t_smp: clip.end_smp, f0_hz: 140 },
      { t_smp: 0, f0_hz: 220 },
    ]);
    expect(updated.ok).toBe(true);
    if (updated.ok) {
      const saved = updated.clip.annotation_controls?.f0_pins?.[0]?.points ?? [];
      expect(saved[0].t_smp).toBe(0);
      expect(saved[0].f0_hz).toBe(220);
      expect(saved[1].t_smp).toBe(updated.clip.end_smp);
      expect(saved[1].f0_hz).toBe(140);

      const shifted = transposeClipF0Semitones(updated.clip, 12, 165);
      expect(shifted.ok).toBe(true);
      if (shifted.ok) {
        const upPts = shifted.clip.annotation_controls?.f0_pins?.[0]?.points ?? [];
        expect(upPts[0].f0_hz).toBeCloseTo(440, 1);
      }

      // Continuous F0 curve sampling & partial freehand stroke splicing
      const sampled = sampleClipF0Curve(updated.clip, 165, 480);
      expect(sampled.length).toBeGreaterThanOrEqual(4);
      expect(sampled[0].f0_hz).toBeCloseTo(220, 0);

      const midStart = Math.round(updated.clip.end_smp * 0.35);
      const midEnd = Math.round(updated.clip.end_smp * 0.7);
      const badStroke = applyFreehandF0Stroke(updated.clip, [
        { t_smp: midStart, f0_hz: 15 },
        { t_smp: midEnd, f0_hz: 200 },
      ]);
      expect(badStroke.ok).toBe(false);

      const drawn = applyFreehandF0Stroke(updated.clip, [
        { t_smp: midStart, f0_hz: 290 },
        { t_smp: Math.round((midStart + midEnd) / 2), f0_hz: 310 },
        { t_smp: midEnd, f0_hz: 280 },
      ]);
      expect(drawn.ok).toBe(true);
      if (drawn.ok) {
        const resampled = sampleClipF0Curve(drawn.clip, 165, 480);
        // Outside stroke keeps prior pitch (~220Hz start) while middle reflects new 290-310Hz contour
        expect(resampled[0].f0_hz).toBeCloseTo(220, 0);
        const midPt = resampled.find((p) => p.t_smp >= midStart && p.t_smp <= midEnd);
        expect(midPt?.f0_hz).toBeGreaterThan(260);
      }
    }
  });

  it('shows VoQS falsetto pitch lift and whisper unvoiced spans even with automatic prosody pins', () => {
    const clip = buildSourcePronunciation('ˈnɔ˞məl ˈvɔɪs. {F fɔlˈsɛtoʊ F}. {W ˈwɪspəɹʷi W}', 'JD2', 'voice-1', 165, 1);
    const regions = extractExploreVoqsRegions(clip);
    expect(regions.some((r) => r.kind === 'falsetto' && r.symbol === 'F')).toBe(true);
    expect(regions.some((r) => r.kind === 'voiceless' && r.symbol === 'W' && r.voiceless)).toBe(true);

    // Simulate Text2Prosody-Lite automatic pins spanning the modal/falsetto utterance
    const falRegion = regions.find((r) => r.kind === 'falsetto')!;
    const whispRegion = regions.find((r) => r.kind === 'voiceless')!;
    clip.annotation_controls = {
      ...clip.annotation_controls,
      phonation_anchor_order: clip.annotation_controls?.phonation_anchor_order ?? [],
      phonation_anchors: clip.annotation_controls?.phonation_anchors ?? {},
      f0_pins: [
        {
          id: 'prosody-explore-run-1',
          start_smp: 0,
          end_smp: clip.end_smp,
          transition_ms: 0,
          exit_fit_ms: 0,
          points: [
            { t_smp: 0, f0_hz: 165 },
            { t_smp: falRegion.startSmp, f0_hz: 168 },
            { t_smp: clip.end_smp, f0_hz: 158 },
          ],
        },
      ],
    };

    const sampled = sampleClipF0Curve(clip, 165, 480, { synthMode: 'neural' });
    const modalPts = sampled.filter((p) => p.t_smp < falRegion.startSmp - 1000);
    const falPts = sampled.filter((p) => p.t_smp >= falRegion.startSmp + 1000 && p.t_smp < falRegion.endSmp - 1000);
    expect(modalPts.length).toBeGreaterThan(3);
    expect(falPts.length).toBeGreaterThan(3);
    const modalMedian = [...modalPts].map((p) => p.f0_hz).sort((a, b) => a - b)[Math.floor(modalPts.length / 2)];
    const falMedian = [...falPts].map((p) => p.f0_hz).sort((a, b) => a - b)[Math.floor(falPts.length / 2)];
    expect(modalMedian).toBeGreaterThan(130);
    expect(modalMedian).toBeLessThan(220);
    expect(falMedian).toBeGreaterThan(320);
    expect(falMedian).toBeGreaterThan(modalMedian * 1.7);

    // Whisper segments must classify as unvoiced
    const flat = flattenExplorePhones(clip);
    const midWhisperT = Math.round((whispRegion.startSmp + whispRegion.endSmp) / 2);
    const whisperSeg = flat.find((f) => f.segment.start_smp <= midWhisperT && f.segment.end_smp > midWhisperT)?.segment;
    expect(isExploreSampleVoiced(clip, whisperSeg, midWhisperT)).toBe(false);
    const midFalT = Math.round((falRegion.startSmp + falRegion.endSmp) / 2);
    const falSeg = flat.find((f) => f.segment.start_smp <= midFalT && f.segment.end_smp > midFalT && f.segment.voiced)?.segment;
    if (falSeg) {
      const segMid = Math.round((falSeg.start_smp + falSeg.end_smp) / 2);
      expect(isExploreSampleVoiced(clip, falSeg, segMid)).toBe(true);
    }
  });

  it('reflects VoQS creaky, IPA creaky diacritic lowering, and neural vs physical bounds', () => {
    const creakClip = buildSourcePronunciation('{C ma⁵⁵ C}', 'JD2', 'voice-1', 165, 1);
    const creakNeural = sampleClipF0Curve(creakClip, 165, 480, { synthMode: 'neural' });
    const creakPhysical = sampleClipF0Curve(creakClip, 165, 480, { synthMode: 'physical' });
    const midNeural = creakNeural[Math.floor(creakNeural.length / 2)].f0_hz;
    const midPhys = creakPhysical[Math.floor(creakPhysical.length / 2)].f0_hz;
    expect(midNeural).toBeLessThan(55);
    expect(midPhys).toBeGreaterThanOrEqual(40);

    const diacClip = buildSourcePronunciation('a̰', 'JD2', 'voice-1', 165, 1);
    expect(extractExploreVoqsRegions(diacClip).some((r) => r.kind === 'creaky')).toBe(true);
    const diacCurve = sampleClipF0Curve(diacClip, 165, 480, { synthMode: 'neural' });
    expect(diacCurve[Math.floor(diacCurve.length / 2)].f0_hz).toBeLessThan(95);

    const falClip = buildSourcePronunciation('{F ma⁵⁵ F}', 'JD2', 'voice-1', 165, 1);
    const falNeuralMax = Math.max(...sampleClipF0Curve(falClip, 165, 480, { synthMode: 'neural' }).map((p) => p.f0_hz));
    const falPhysMax = Math.max(...sampleClipF0Curve(falClip, 165, 480, { synthMode: 'physical' }).map((p) => p.f0_hz));
    expect(falNeuralMax).toBeGreaterThan(360);
    expect(falPhysMax).toBeLessThanOrEqual(576);
  });

  it('scales speaker register ratio without double-scaling freehand edits and preserves untouched VoQS shifts', () => {
    const clip = buildSourcePronunciation('ˈnɔ˞məl ˈvɔɪs. {F fɔlˈsɛtoʊ F}', 'JD2', 'voice-1', 165, 1);
    const femaleRatio = 248.6 / 165;
    const regions = extractExploreVoqsRegions(clip);
    const falRegion = regions.find((r) => r.kind === 'falsetto')!;

    const modalOnly = sampleClipF0Curve(clip, 165, 480, {
      synthMode: 'neural',
      speechRegisterRatio: femaleRatio,
    }).filter((p) => p.t_smp < falRegion.startSmp - 1000);
    const medianModal = [...modalOnly].map((p) => p.f0_hz).sort((a, b) => a - b)[Math.floor(modalOnly.length / 2)];
    expect(medianModal).toBeGreaterThan(215);

    // Draw 300 Hz across only the first half of the modal section; verify zero double scaling AND preserved falsetto
    const drawEnd = Math.max(2400, Math.round(falRegion.startSmp * 0.65));
    const stroked = applyFreehandF0Stroke(
      clip,
      [
        { t_smp: 0, f0_hz: 300 },
        { t_smp: Math.round(drawEnd * 0.5), f0_hz: 300 },
        { t_smp: drawEnd, f0_hz: 300 },
      ],
      { fallbackF0Hz: 165, speechRegisterRatio: femaleRatio, synthMode: 'neural' },
    );
    expect(stroked.ok).toBe(true);
    if (stroked.ok) {
      const after = sampleClipF0Curve(stroked.clip, 165, 480, {
        synthMode: 'neural',
        speechRegisterRatio: femaleRatio,
      });
      const drawnSample = after.find((p) => p.t_smp >= Math.round(drawEnd * 0.3) && p.t_smp <= Math.round(drawEnd * 0.7));
      expect(drawnSample?.f0_hz).toBeCloseTo(300, 0);
      const falAfter = after.filter((p) => p.t_smp >= falRegion.startSmp + 1000);
      const falMax = Math.max(...falAfter.map((p) => p.f0_hz));
      expect(falMax).toBeGreaterThan(360);
    }
  });

  it('transposes modal and falsetto regions uniformly and reflects natural unmarked pitch mode', () => {
    const clip = buildSourcePronunciation('ˈnɔ˞məl ˈvɔɪs. {F fɔlˈsɛtoʊ F}', 'JD2', 'voice-1', 165, 1);
    const regions = extractExploreVoqsRegions(clip);
    const falRegion = regions.find((r) => r.kind === 'falsetto')!;
    const before = sampleClipF0Curve(clip, 165, 480, { synthMode: 'neural' });
    const shifted = transposeClipF0Semitones(clip, 2, 165, false, { synthMode: 'neural' });
    expect(shifted.ok).toBe(true);
    if (shifted.ok) {
      const after = sampleClipF0Curve(shifted.clip, 165, 480, { synthMode: 'neural' });
      const idxFal = after.findIndex((p) => p.t_smp >= falRegion.startSmp + 1500);
      expect(idxFal).toBeGreaterThan(0);
      const expectedRatio = Math.pow(2, 2 / 12);
      expect(after[idxFal].f0_hz / before[idxFal].f0_hz).toBeCloseTo(expectedRatio, 1);
      expect(after[idxFal].f0_hz).toBeGreaterThan(380);
    }

    const unmarked = buildSourcePronunciation('a', 'JD2', 'voice-1', 165, 1);
    const flatCurve = sampleClipF0Curve(unmarked, 165, 480, { unmarkedPitchMode: 'flat' });
    const natCurve = sampleClipF0Curve(unmarked, 165, 480, { unmarkedPitchMode: 'natural' });
    const maxDiff = Math.max(...flatCurve.map((p, i) => Math.abs(p.f0_hz - natCurve[i].f0_hz)));
    expect(maxDiff).toBeGreaterThan(1.5);
  });

  it('rejects out-of-range duration scaling and phone floors without silent clamping, and guards out-of-range XML entities', () => {
    const clip = buildSourcePronunciation('swan⁵¹', 'JD2', 'voice-1', 165, 1);
    const tooSlow = scaleClipDurationFactor(clip, 0.2);
    expect(tooSlow.ok).toBe(false);
    const tooFast = scaleClipDurationFactor(clip, 4.5);
    expect(tooFast.ok).toBe(false);
    const floorViolation = scaleClipDurationFactor(clip, 0.25);
    expect(floorViolation.ok).toBe(false);
    const validScale = scaleClipDurationFactor(clip, 1.5);
    expect(validScale.ok).toBe(true);

    // Out-of-range numeric XML entities (> 0x10FFFF) must not throw RangeError during DOCX parsing
    const docXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
      <w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
        <w:body><w:p><w:r><w:t>test &#x110000; &#x4E2D;</w:t></w:r></w:p></w:body>
      </w:document>`;
    const bytes = zipSync({ 'word/document.xml': strToU8(docXml) });
    const parsed = parseDocxBytes(bytes, 'entities.docx');
    expect(parsed.plainText).toContain('中');
    expect(parsed.html).toContain('&amp;#x110000;');
  });
});
