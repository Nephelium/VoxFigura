import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  HISTORICAL_CHINESE_SCHEMES,
  SINITIC_DIALECT_SCHEMES,
  japaneseKanjiReadingsFor,
  loadHistoricalChineseDictionary,
  loadSiniticDialectDictionary,
  lookupSiniticDialectHanRun,
  planReading,
  reviewText,
  type MappingStandard,
} from '@vocalcut/g2p';
import { buildDictionaryEntryCompiledData, compileDialectTextFragment } from '@/components/research/dictionary-synthesis';
import { buildArrangerPersonalMaps } from '@/components/studio/arranger-dictionaries';
import { importUserLexiconJson } from './user-lexicon';
import {
  DIALECT_BYOD_NOTICE,
  convertDialectByodPhrase,
  convertDialectByodSyllable,
  detectDialectByodPreset,
  extractRimeHeaderNotice,
  parseDialectByodTable,
} from './dialect-byod-import';
import {
  directiveProsodyHint,
  directiveToBracketLanguageTag,
  resolveBracketDirective,
} from './dictionary-registry';
import { normalizedPhone, parseIpaSuprasegmentals } from './ipa-segments';
import { isDictionaryIpa } from './pronunciation-dictionaries';

const ROOT = path.resolve(__dirname, '../..');

describe('Sinitic dialect dictionaries (Tier 1 & Tier 2) and Tier 3 clean-room BYOD', () => {
  it('verifies manifest, SHA-256 digests, license files, and hard exclusions on disk', () => {
    const manifestPath = path.join(ROOT, 'public/vocal-tract/assets/sinitic-dialects-v1/manifest.json');
    const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8')) as {
      totalShards: number;
      files: Record<string, { bytes: number; sha256: string; licenseFile: string; dialectId: string }>;
    };
    const fileEntries = Object.entries(manifest.files);
    expect(fileEntries.length).toBe(21);
    expect(manifest.totalShards).toBe(21);

    const forbiddenPattern = /Taijit|Maryknoll|Embree|Kauiokpoo|KamJitian|CikLinBekIn\.md|詞表\.tsv|dist\/|現代漢語|hokkien|nanning\.tsv/i;
    for (const [fname, meta] of fileEntries) {
      expect(fname).not.toMatch(forbiddenPattern);
      const shardPath = path.join(ROOT, 'public/vocal-tract/assets/sinitic-dialects-v1', fname);
      expect(fs.existsSync(shardPath), shardPath).toBe(true);
      const buf = fs.readFileSync(shardPath);
      expect(buf.byteLength).toBe(meta.bytes);
      const digest = crypto.createHash('sha256').update(buf).digest('hex');
      expect(digest).toBe(meta.sha256);
      const licPath = path.join(ROOT, meta.licenseFile);
      expect(fs.existsSync(licPath), licPath).toBe(true);
      expect(fs.readFileSync(licPath, 'utf8').length).toBeGreaterThan(200);
    }
  });

  it('loads all 20 built-in dialect schemes cleanly with normalized IPA and enforces beida-18/beida-zihui/liu-19 catalogOnly', async () => {
    expect(SINITIC_DIALECT_SCHEMES.length).toBe(20);

    const forbiddenArtifacts = /ʔ̚|z[\u0329\u030d]|ʐ[\u0329\u030d]|⁻|[¹²³⁴⁵]/u;
    for (const scheme of SINITIC_DIALECT_SCHEMES) {
      const lex = await loadSiniticDialectDictionary(scheme.id);
      expect(lex.orderedKeys.length, scheme.id).toBeGreaterThan(500);
      expect(lex.catalogOnly).toBe(scheme.catalogOnly);

      for (const key of lex.orderedKeys.slice(0, 120)) {
        const rec = lex.entries.get(key);
        expect(rec).toBeDefined();
        for (const ipa of rec!.ipas) {
          expect(ipa, `${scheme.id}:${key}`).not.toMatch(forbiddenArtifacts);
        }
      }
    }

    const nanTw = await loadSiniticDialectDictionary('nan-tw');
    expect(nanTw.maxWordLen).toBeGreaterThanOrEqual(2);
    expect(nanTw.chars.get('台')?.length).toBeGreaterThan(0);
    const taipeiRun = lookupSiniticDialectHanRun('台北', nanTw);
    expect(taipeiRun[0][0]).toBe('tai˨˦(˧˧)');
    expect(taipeiRun[1][0]).toBe('pak̚˧˨');
    expect(taipeiRun[1][0]).not.toBe('pak̚˦˦');

    const hakMh = await loadSiniticDialectDictionary('hak-mh');
    const hakSample = [...hakMh.chars.values()].flat();
    expect(hakSample.some((ipa) => /[t͡]?ʃ|p̚|t̚|k̚/u.test(ipa))).toBe(true);

    const yueNn = await loadSiniticDialectDictionary('yue-nn');
    const yueNnSample = [...yueNn.chars.values()].flat();
    expect(yueNnSample.some((ipa) => ipa.includes('ɬ'))).toBe(true);

    const cspNn = await loadSiniticDialectDictionary('csp-nn');
    expect([...cspNn.chars.values()].flat().some((ipa) => ipa.includes('ɬ'))).toBe(true);

    const wuuNb = await loadSiniticDialectDictionary('wuu-nb');
    const wuuNbSample = [...wuuNb.chars.values()].flat();
    expect(wuuNbSample.some((ipa) => ipa.includes('ʔ'))).toBe(true);
    expect(wuuNbSample.some((ipa) => ipa.includes('ŋ̩'))).toBe(true);
    expect(wuuNb.chars.get('魚')?.some((ipa) => ipa.startsWith('ɦy'))).toBe(true);
    expect(wuuNb.chars.get('夜')?.some((ipa) => ipa.startsWith('ɦia'))).toBe(true);
    expect(wuuNb.chars.get('用')?.some((ipa) => ipa.startsWith('ɦyoŋ'))).toBe(true);
    expect(wuuNb.chars.get('華')?.some((ipa) => ipa.startsWith('ɦu'))).toBe(true);

    const fz1929 = await loadSiniticDialectDictionary('cdo-fz-1929');
    const fzSample = [...fz1929.chars.values()].flat();
    expect(fzSample.some((ipa) => ipa.includes('ʔ'))).toBe(true);
    expect(fzSample.some((ipa) => ipa.includes('ɔyŋ') || ipa.includes('ɔyʔ'))).toBe(true);

    const beida = await loadSiniticDialectDictionary('beida-18');
    expect(beida.catalogOnly).toBe(true);
    expect(lookupSiniticDialectHanRun('北京上海', beida)).toEqual([[], [], [], []]);

    const cmnCd = await loadSiniticDialectDictionary('cmn-cd');
    expect(cmnCd.catalogOnly).toBeFalsy();
    expect(lookupSiniticDialectHanRun('日好上儿', cmnCd).map((list) => list[0])).toEqual([
      'ʐʅ˨˩',
      'xau˥˧',
      'saŋ˨˩˧',
      'ɚ˨˩',
    ]);
    expect(lookupSiniticDialectHanRun('局缩', cmnCd).map((list) => list[0])).toEqual([
      't͡ɕyo˨˩',
      'so˨˩',
    ]);

    const zihui = await loadSiniticDialectDictionary('beida-zihui');
    expect(zihui.catalogOnly).toBe(true);
    for (const entry of zihui.entries.values()) {
      for (const ipa of entry.ipas) {
        expect(ipa).not.toContain('(');
      }
    }

    const liu19 = await loadSiniticDialectDictionary('liu-19');
    expect(liu19.catalogOnly).toBe(true);
  });

  it('has zero canonical alias collisions across language routes, historical schemes, and sinitic schemes', () => {
    const seen = new Map<string, string>();
    for (const h of HISTORICAL_CHINESE_SCHEMES) {
      for (const alias of h.defaultAliases) {
        const key = alias.toLowerCase().trim();
        expect(seen.has(key), `collision on ${alias}`).toBe(false);
        seen.set(key, h.dictId);
      }
    }
    for (const s of SINITIC_DIALECT_SCHEMES) {
      if (s.catalogOnly) {
        expect(s.defaultAliases).toEqual([]);
        expect(resolveBracketDirective(`【${s.shortLabel}】`)).toBeNull();
        continue;
      }
      for (const alias of s.defaultAliases) {
        const key = alias.toLowerCase().trim();
        expect(seen.has(key), `collision on sinitic alias ${alias}`).toBe(false);
        seen.set(key, s.dictId);
        const dir = resolveBracketDirective(`【${alias}】`);
        expect(dir?.dictionaryId, alias).toBe(s.dictId);
        expect(directiveToBracketLanguageTag(dir), alias).toBe('ipa');
        expect(directiveProsodyHint(dir), alias).toBe('ipa');
      }
    }
    // `白话` must stay bound to Cantonese, while `南宁白话` routes to `builtin:dia-yue-nn`
    expect(resolveBracketDirective('【白话】')?.routedLang).toBe('yue');
    expect(resolveBracketDirective('【南宁白话】')?.dictionaryId).toBe('builtin:dia-yue-nn');
  });

  it('normalizes z̩/ʐ̩/ŋ̍, splits U+207B sandhi tones, and scales bare ʔ checked tones shorter', async () => {
    expect(normalizedPhone('z\u0329')).toBe('ɿ');
    expect(normalizedPhone('z\u030d')).toBe('ɿ');
    expect(normalizedPhone('ʐ\u0329')).toBe('ʅ');
    expect(normalizedPhone('ʐ\u030d')).toBe('ʅ');
    expect(normalizedPhone('ŋ\u030d')).toBe('ŋ̩');
    expect(normalizedPhone('m\u030d')).toBe('m̩');
    expect(normalizedPhone('n\u030d')).toBe('n̩');

    const sandhi = parseIpaSuprasegmentals('t͡ɕyɛ⁴¹⁻⁴⁴');
    expect(sandhi.citationTone).toBe('41');
    expect(sandhi.sandhiTone).toBe('44');
    expect(sandhi.effectiveTone).toBe('44');

    const checkedBare = parseIpaSuprasegmentals('pəʔ˧˨');
    expect(checkedBare.checked).toBe(true);
    expect(checkedBare.durationScale).toBeLessThan(1);
    expect(isDictionaryIpa('tsɿ⁴¹⁻⁴⁴')).toBe(true);

    const testProfile = {
      id: 'test-checked',
      name: 'Test',
      base: 'cmn' as const,
      tones: [
        { id: '1', name: '平', chao: '32', pts: [60, 60, 75], checked: false, f0: [{ u: 0, hz: 200 }, { u: 1, hz: 190 }] },
      ],
      sandhi: [],
      lexicon: [],
      poseSetId: 'JD2',
    };
    const openFrag = compileDialectTextFragment(testProfile, '[pa˧˨]', {
      speaker: 'JD2',
      fRef: 210,
      rateScale: 1,
      poseSetId: 'JD2',
      idPrefix: 'open',
      usePersonalOverlay: false,
    });
    const checkedFrag = compileDialectTextFragment(testProfile, '[paʔ˧˨]', {
      speaker: 'JD2',
      fRef: 210,
      rateScale: 1,
      poseSetId: 'JD2',
      idPrefix: 'chk',
      usePersonalOverlay: false,
    });
    expect(checkedFrag.totalSmp).toBeLessThan(openFrag.totalSmp);

    const siniticStopSyl = await buildDictionaryEntryCompiledData({
      sourceKind: 'sinitic',
      row: { id: 'sin-chk', word: '百', ipa: 'pak˧˨' },
      mode: 'syllable',
      speaker: 'JD2',
      fRef: 210,
      rateScale: 1,
      poseSetId: 'JD2',
      useTextProsody: false,
    });
    const stopSeg = siniticStopSyl.syllables[siniticStopSyl.syllableOrder[0]]?.segments.at(-1);
    expect(stopSeg?.stop_timing?.aspiration_ms ?? 0).toBe(0);
    expect(stopSeg?.stop_timing?.release_ms ?? 1).toBe(1);
  });

  it('routes reviewText strictly through siniticLexicon and BYOD ipa personal buckets without Mandarin fallback', async () => {
    const std: MappingStandard = 'UntPhesoca宽';
    const hakMh = await loadSiniticDialectDictionary('hak-mh');
    const overrideMap = new Map<string, string[]>([['客', ['kʰak̚˩˩']]]);
    const rows = reviewText('客𪜶', std, new Map(), new Map(), undefined, {
      siniticLexicon: hakMh,
      personalByLang: { ipa: overrideMap },
    });
    expect(rows.length).toBe(2);
    expect(rows[0].word).toBe('客');
    expect(rows[0].ipa).toBe('kʰak̚˩˩');
    expect(rows[0].language).toBe('ipa');
    expect(rows[1].word).toBe('𪜶');
    expect(rows[1].missingInLexicon).toBe(true);
    expect(rows[1].missingSchemeId).toBe('hak-mh');
    expect(rows[1].ipa).toBe('');

    // Tier 3 external:sinitic BYOD strict routing with multi-char entry splitting
    const byodMap = new Map<string, string[]>([
      ['成都', ['t͡sʰən˨˩ tu˥˥']],
    ]);
    const byodRows = reviewText('成都𪜶', std, new Map(), new Map(), undefined, {
      initialLanguageTag: 'ipa',
      personalByLang: { ipa: byodMap },
    });
    expect(byodRows.length).toBe(3);
    expect(byodRows[0].word).toBe('成');
    expect(byodRows[0].ipa).toBe('t͡sʰən˨˩');
    expect(byodRows[0].language).toBe('ipa');
    expect(byodRows[0].prosodyLangHint).toBe('ipa');
    expect(byodRows[1].word).toBe('都');
    expect(byodRows[1].ipa).toBe('tu˥˥');
    expect(byodRows[2].word).toBe('𪜶');
    expect(byodRows[2].missingInLexicon).toBe(true);
    expect(byodRows[2].ipa).toBe('');
  });

  it('converts all 5 Tier 3 BYOD dialect presets + raw IPA using synthetic fixtures and preserves Rime notices', () => {
    expect(convertDialectByodSyllable('chen2', 'shupin-sichuan')).toBe('t͡ʂʰən˨˩');
    expect(convertDialectByodPhrase('chen2 du1', 'shupin-sichuan')).toBe('t͡ʂʰən˨˩ tu˥˥');
    expect(convertDialectByodSyllable('ye1', 'shupin-sichuan')).toBe('iɛ˥˥');
    expect(convertDialectByodSyllable('han3', 'hubehua-wuhan')).toBe('xan˦˨');
    expect(convertDialectByodSyllable('phang2', 'sautungva-xiang')).toBe('pʰaŋ˩˧');
    expect(convertDialectByodSyllable('zhii1', 'hakka-taibu')).toBe('t͡ʃʅ˧˧');
    expect(convertDialectByodSyllable('hak5', 'hakka-taibu')).toBe('hak̚˨˩');
    expect(convertDialectByodSyllable('hloh7', 'hinghua-putian')).toBe('ɬoʔ˦');
    expect(convertDialectByodSyllable('z\u032941', 'raw-ipa-dialect')).toBe('ɿ˦˩');

    const syntheticRime = [
      '# Rime dictionary',
      '# Copyright (c) Synthetic Fixture Author (BYOD Test Only)',
      '---',
      'name: synthetic_shupin_test',
      'version: "0.1"',
      '...',
      '成都\tchen2 du1\t100',
      '四\tsi4\t90',
    ].join('\n');
    const meta = extractRimeHeaderNotice(syntheticRime);
    expect(meta.rimeName).toBe('synthetic_shupin_test');
    expect(meta.headerNotice).toContain('Synthetic Fixture Author');
    expect(detectDialectByodPreset('shupin_custom.dict.yaml', ['chen2 du1'], meta.rimeName)).toBe('shupin-sichuan');
    expect(detectDialectByodPreset('oc.tsv', ['*kˤro[n]'], undefined)).toBeNull();

    const parsed = parseDialectByodTable(
      [
        ['成都', 'chen2 du1', '地名'],
        ['四', 'si4', ''],
      ],
      {
        preset: 'shupin-sichuan',
        detectedLicense: meta.headerNotice,
      },
    );
    expect(parsed.entries.length).toBe(2);
    expect(parsed.entries[0].language).toBe('ipa');
    expect(parsed.entries[0].ipaJoined).toBe('t͡ʂʰən˨˩ tu˥˥');
    expect(parsed.entries[1].ipaJoined).toBe('sɿ˨˩˧');
    expect(parsed.externalNotice).toContain('Synthetic Fixture Author');
    expect(parsed.externalNotice).toContain(DIALECT_BYOD_NOTICE);

    // Arranger personal map preserves altIpas for external:sinitic BYOD books
    const multiReading = parseDialectByodTable(
      [
        ['重', 'cong2', ''],
        ['重', 'zhong4', ''],
      ],
      { preset: 'shupin-sichuan' },
    );
    const imported = importUserLexiconJson(JSON.stringify({
      name: '合成蜀拼多音测试',
      baseDictionaryId: 'external:sinitic',
      entries: Object.fromEntries(multiReading.entries.map((e) => [e.key, e])),
    }));
    expect(imported).not.toBeNull();
    const arrangerMaps = buildArrangerPersonalMaps('UntPhesoca宽', undefined, imported!.id);
    expect(arrangerMaps.ipa.get('重')?.length).toBeGreaterThanOrEqual(2);
  });

  it('switches cleanly on explicit 【中文】/【粤语】/【日语】/【中古】 tags even when siniticLexicon is active', async () => {
    const std: MappingStandard = 'UntPhesoca宽';
    const [hakMh, untLtc, jaKanji] = await Promise.all([
      loadSiniticDialectDictionary('hak-mh'),
      loadHistoricalChineseDictionary('unt'),
      japaneseKanjiReadingsFor('東京'),
    ]);

    const rows = reviewText(
      '客【中文】你【粤语】佢【日语】東京【中古】東【国际音标】客',
      std,
      new Map(),
      new Map(),
      undefined,
      {
        siniticLexicon: hakMh,
        ltcLexicon: untLtc,
        jaKanji,
      },
    );

    expect(rows.map((r) => ({ word: r.word, language: r.language }))).toEqual([
      { word: '客', language: 'ipa' },
      { word: '你', language: 'zh' },
      { word: '佢', language: 'yue' },
      { word: 'と', language: 'ja' },
      { word: 'ー', language: 'ja' },
      { word: 'きょ', language: 'ja' },
      { word: 'ー', language: 'ja' },
      { word: '東', language: 'ltc' },
      { word: '客', language: 'ipa' },
    ]);
    // Confirm the Japanese & Middle Chinese rows actually used their respective dictionaries
    expect(rows[3].sourceWord).toBe('東京');
    expect(rows[3].ipa).toBe('to̞');
    expect(rows[7].ipa).toBeTruthy();
    expect(rows[0].ipa).toBe(rows[8].ipa);

    // Superscript neutral tone ⁰ is decoded without being flagged as missing IPA
    const plan = planReading({ word: '上', ipa: 'ʂaŋ⁰', choices: ['ʂaŋ⁰'], pause: 0, language: 'zh' }, ['ʂ', 'a', 'ŋ']);
    expect(plan.missing).toEqual([]);
  });

  it('cleans MCPDict single-dialect TSV tables cleanly via mcpdict-single-table BYOD preset', () => {
    const parsed = parseDialectByodTable(
      [
        ['漢字', '讀音', '註釋'],
        ['白', 'bɦak5', '白读'],
        ['你', 'ni35', ''],
        ['絲', 'sz̩1+', ''],
        ['八', 'pat5(33)', ''],
        ['啊', 'ʔa55=', ''],
        ['尼', 'niᶻ21', ''],
        ['黑', 'həʔ1', ''],
      ],
      {
        preset: 'mcpdict-single-table',
        hasHeader: true,
        detectedLicense: 'Synthetic MCPDict Single Table Fixture',
      },
    );
    expect(parsed.presetUsed).toBe('mcpdict-single-table');
    const byWord = new Map(parsed.entries.map((e) => [e.word, e.ipaJoined]));
    expect(byWord.get('白')).toBe('bʱak̚˥');
    expect(byWord.get('你')).toBe('ni˧˥');
    expect(byWord.get('絲')).toBe('sɿ˩');
    expect(byWord.get('八')).toBe('pat̚˥');
    expect(byWord.get('啊')).toBe('ʔa˥˥');
    expect(byWord.get('尼')).toBe('ni˨˩');
    expect(byWord.get('黑')).toBe('həʔ˩');
  });
});
