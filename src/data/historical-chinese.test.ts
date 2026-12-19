import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  addDictionaryAlias,
  directiveProsodyHint,
  directiveToBracketLanguageTag,
  findAliasOwner,
  getDictionaryCustomAliases,
  hasDefaultDictionaryAliases,
  removeDictionaryAlias,
  resetDictionaryCustomAliases,
  resolveBracketDirective,
  setDictionaryAliases,
} from './dictionary-registry';
import { isDictionaryIpa } from './pronunciation-dictionaries';
import { parseIpaSuprasegmentals, splitPhoneNotation } from './ipa-segments';
import { preloadPtbIpaPresets, resolvePtbIpaPose } from './ptb-ipa-presets';
import { buildBeijing2075LexiconData } from '../../packages/g2p-ts/src/beijing-2075';
import {
  activeUserLexiconBook,
  buildPersonalG2pMap,
  lookupUserLexiconReading,
  saveSyllableToUserLexicon,
  userLexiconBooks,
} from './user-lexicon';

describe('Middle Chinese Qieyun registry, lexicon isolation, and JD2 pose coverage', () => {
  beforeEach(() => {
    resetDictionaryCustomAliases('builtin:ltc-zhengzhang');
    resetDictionaryCustomAliases('builtin:ltc-unt');
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    resetDictionaryCustomAliases('builtin:ltc-zhengzhang');
    resetDictionaryCustomAliases('builtin:ltc-unt');
  });

  it('keeps bare 【unt】 unbound, supports default alias 3-state deletion, preemption, reset, and ltc->ipa prosody hint', () => {
    // Bare 【unt】 must NOT trigger unt Qieyun reconstruction by default
    expect(resolveBracketDirective('【unt】')).toBeNull();
    expect(resolveBracketDirective('【unt切韵】')?.dictionaryId).toBe('builtin:ltc-unt');
    expect(resolveBracketDirective('【polyhedron】')?.dictionaryId).toBe('builtin:ltc-polyhedron');
    expect(resolveBracketDirective('【Polyhedron】')?.dictionaryId).toBe('builtin:ltc-polyhedron');
    expect(resolveBracketDirective('【古韵2022】')?.dictionaryId).toBe('builtin:ltc-polyhedron');
    expect(resolveBracketDirective('【polyhedron2014】')?.dictionaryId).toBe('builtin:ltc-polyhedron-2014');
    expect(resolveBracketDirective('【古韵2014】')?.dictionaryId).toBe('builtin:ltc-polyhedron-2014');
    expect(resolveBracketDirective('【郑张】')?.dictionaryId).toBe('builtin:ltc-zhengzhang');

    const ltcDir = resolveBracketDirective('【中古】');
    expect(ltcDir?.routedLang).toBe('ltc');
    // Crucial: Text2Prosody bridge rejects 'ltc' and requires 'ipa'
    expect(directiveProsodyHint(ltcDir)).toBe('ipa');

    // Check new default bracket directives across Old Chinese, Later Han, and post-Qieyun schemes
    const newDirectives: Array<[string, string]> = [
      ['【上古】', 'builtin:ltc-pboc'],
      ['【pboc】', 'builtin:ltc-pboc'],
      ['【沙加尔】', 'builtin:ltc-sagart2019-oc'],
      ['【sagart】', 'builtin:ltc-sagart2019-oc'],
      ['【许思莱上古】', 'builtin:ltc-schuessler-oc'],
      ['【ocm】', 'builtin:ltc-schuessler-oc'],
      ['【王力上古】', 'builtin:ltc-wangli-oc'],
      ['【王力】', 'builtin:ltc-wangli'],
      ['【李方桂】', 'builtin:ltc-lifangkuei-oc'],
      ['【李方桂上古】', 'builtin:ltc-lifangkuei-oc'],
      ['【东汉音】', 'builtin:ltc-schuessler-lhan'],
      ['【lhan】', 'builtin:ltc-schuessler-lhan'],
      ['【盛唐】', 'builtin:ltc-high-tang'],
      ['【中唐】', 'builtin:ltc-mid-tang'],
      ['【北宋】', 'builtin:ltc-n-song'],
      ['【蒙古字韵】', 'builtin:ltc-mongol'],
      ['【中原音韵】', 'builtin:ltc-zhongyuan'],
      ['【老国音】', 'builtin:ltc-onp'],
    ];
    for (const [token, expectedId] of newDirectives) {
      const dir = resolveBracketDirective(token);
      expect(dir?.kind, token).toBe('dictionary');
      expect(dir?.dictionaryId, token).toBe(expectedId);
      expect(directiveToBracketLanguageTag(dir), token).toBe('ltc');
      expect(directiveProsodyHint(dir), token).toBe('ipa');
    }

    // Dormant experimental schemes are not exposed as active bracket directives
    expect(resolveBracketDirective('【不通话】')).toBeNull();
    expect(resolveBracketDirective('【2075北京话】')).toBeNull();

    // 3-state byDictionary deletion: removing ALL default aliases persists `[]` and does NOT resurrect them
    expect(hasDefaultDictionaryAliases('builtin:ltc-zhengzhang')).toBe(true);
    removeDictionaryAlias('builtin:ltc-zhengzhang', '郑张中古');
    removeDictionaryAlias('builtin:ltc-zhengzhang', '郑张');
    expect(getDictionaryCustomAliases('builtin:ltc-zhengzhang')).toEqual([]);
    expect(resolveBracketDirective('【郑张】')).toBeNull();

    // Explicit reset brings defaults back
    resetDictionaryCustomAliases('builtin:ltc-zhengzhang');
    expect(getDictionaryCustomAliases('builtin:ltc-zhengzhang')).toEqual(['郑张中古', '郑张']);
    expect(resolveBracketDirective('【郑张】')?.dictionaryId).toBe('builtin:ltc-zhengzhang');

    // Preemption: assigning '郑张' to a personal book removes it from builtin:ltc-zhengzhang and persists remaining default
    const personalId = activeUserLexiconBook.value.id;
    const addRes = addDictionaryAlias(personalId, '郑张');
    expect(addRes.ok).toBe(true);
    expect(findAliasOwner('郑张')).toMatchObject({ kind: 'dictionary', id: personalId });
    expect(getDictionaryCustomAliases('builtin:ltc-zhengzhang')).toEqual(['郑张中古']);
    setDictionaryAliases(personalId, []);
    resetDictionaryCustomAliases('builtin:ltc-zhengzhang');
  });

  it('isolates personal ltc lexicon overrides strictly by scheme standard and away from Mandarin', () => {
    const saved = saveSyllableToUserLexicon({
      word: '天',
      language: 'ltc',
      standard: 'builtin:ltc-unt',
      ipaPhones: ['t̙ʰ', 'e', 'n'],
      ipaJoined: 't̙ʰen˦',
    });
    expect(saved).not.toBeNull();
    expect(saved?.standard).toBe('builtin:ltc-unt');

    // Lookup under matching ltc scheme finds it; lookup under zhengzhang or Mandarin zh does NOT
    expect(
      lookupUserLexiconReading({ word: '天', language: 'ltc' }, 'builtin:ltc-unt', undefined, true)?.ipaJoined,
    ).toBe('t̙ʰen˦');
    expect(
      lookupUserLexiconReading({ word: '天', language: 'ltc' }, 'builtin:ltc-zhengzhang', undefined, true),
    ).toBeUndefined();
    expect(
      lookupUserLexiconReading({ word: '天', language: 'zh' }, 'UntPhesoca宽', undefined, true),
    ).toBeUndefined();

    const untMap = buildPersonalG2pMap('builtin:ltc-unt', activeUserLexiconBook.value.id, true, new Set(['ltc']));
    const zzMap = buildPersonalG2pMap('builtin:ltc-zhengzhang', activeUserLexiconBook.value.id, true, new Set(['ltc']));
    expect(untMap.get('天')).toEqual(['t̙ʰen˦']);
    expect(zzMap.get('天')).toBeUndefined();

    // Clean up added entry
    if (saved) {
      const nextEntries = { ...activeUserLexiconBook.value.entries };
      delete nextEntries[saved.key];
      userLexiconBooks.value = userLexiconBooks.value.map((b) =>
        b.id === activeUserLexiconBook.value.id ? { ...b, entries: nextEntries } : b,
      );
    }
  });

  it('resolves EVERY unique phoneme emitted across all 21 active schemes in JD2 without unknown [ə] fallback', async () => {
    vi.stubGlobal('fetch', async (url: string | URL) => {
      const cleanRel = String(url).replace(/^\//, '');
      const filePath = path.resolve(process.cwd(), 'public', cleanRel);
      const text = fs.readFileSync(filePath, 'utf8');
      return new Response(text, {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    });

    const ok = await preloadPtbIpaPresets('JD2');
    expect(ok).toBe(true);

    // Every special Sinological / historical symbol must avoid schwa fallback
    for (const special of ['ȶ', 'ȡ', 'ȵ', 'ȶɕ', 'ȡʑ', 'ᴇ', 'q̚', 'ʔ̙', 't̙s̙ʰ', 'pʶ', 'bʱ', 'kᵚ', 'ɦᶤ', 'a˞', 'w̥', 'ɻ̍', 'iˤ']) {
      expect(isDictionaryIpa(special), `isDictionaryIpa(${special})`).toBe(true);
      const pose = resolvePtbIpaPose(special, 'JD2');
      expect(pose.matchedName, `${special} should not fall back to schwa`).not.toBe('ə');
    }

    // Scan every unique phoneme from all 21 active compressed shards listed in manifest.json (14 Qieyun + 7 char-table)
    const rootDir = path.resolve(process.cwd(), 'public/vocal-tract/assets/mc-qieyun-v1');
    const manifest = JSON.parse(fs.readFileSync(path.join(rootDir, 'manifest.json'), 'utf8')) as {
      qieyunSchemes: string[];
      charSchemes: string[];
    };
    const activeFiles: Array<{ relDir: string; fname: string; ipaCol: number }> = [
      ...manifest.qieyunSchemes.map((id) => ({ relDir: 'schemes', fname: `${id}.tsv.gz`, ipaCol: 1 })),
      ...manifest.charSchemes.map((id) => ({ relDir: 'char-schemes', fname: `${id}.tsv.gz`, ipaCol: 2 })),
    ];
    const scannedFiles = new Set<string>();
    for (const { relDir, fname, ipaCol } of activeFiles) {
      const tsv = zlib.gunzipSync(fs.readFileSync(path.join(rootDir, relDir, fname))).toString('utf8');
      const seen = new Set<string>();
      const lines = tsv.split(/\r?\n/).slice(1);
      for (const line of lines) {
        if (!line) continue;
        const ipa = line.split('\t')[ipaCol];
        if (ipa && !seen.has(ipa)) seen.add(ipa);
      }
      for (const ipa of seen) {
        expect(isDictionaryIpa(ipa), `${relDir}/${fname}:${ipa}`).toBe(true);
        const pose = resolvePtbIpaPose(ipa.replace(/[˥˦˧˨˩]+$/u, ''), 'JD2');
        expect(pose.params19.every((n) => Number.isFinite(n)), `${relDir}/${fname}:${ipa}`).toBe(true);
      }
      scannedFiles.add(`${relDir}/${fname}`);
    }
    expect(scannedFiles.size).toBe(21);

    // Also keep creaky tone parsing & dormant 2075 Beijing IPA pose coverage verified
    const w02Ok = await preloadPtbIpaPresets('W02');
    expect(w02Ok).toBe(true);
    const bj2075 = buildBeijing2075LexiconData();
    expect(parseIpaSuprasegmentals('pɜ˨˩̰').effectiveTone).toBe('21');
    const unique2075Phones = new Set<string>();
    for (const rec of bj2075.readings.values()) {
      expect(isDictionaryIpa(rec.ipa), `beijing-2075:${rec.ipa}`).toBe(true);
      for (const phone of splitPhoneNotation(rec.ipa)) {
        unique2075Phones.add(phone);
      }
    }
    expect(unique2075Phones.size).toBeGreaterThan(50);
    for (const phone of unique2075Phones) {
      for (const spk of ['JD2', 'W02'] as const) {
        const pose = resolvePtbIpaPose(phone, spk);
        expect(pose.params19.every((n) => Number.isFinite(n)), `${spk}:${phone}`).toBe(true);
        if (!phone.startsWith('ə') && !phone.startsWith('ɚ')) {
          expect(pose.matchedName, `${spk}:${phone} should not fall back to unknown schwa`).not.toBe('ə');
        }
      }
    }
  }, 20000);

  it('resolves 【nulll】 to PBOC and verifies reordered classical primary readings on disk', () => {
    expect(resolveBracketDirective('【nulll】')?.dictionaryId).toBe('builtin:ltc-pboc');
    expect(resolveBracketDirective('【Nulll】')?.dictionaryId).toBe('builtin:ltc-pboc');
    const manifestPath = path.resolve(process.cwd(), 'public/vocal-tract/assets/mc-qieyun-v1/manifest.json');
    const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8')) as {
      upstream?: { 'Qwert-ly/xtext'?: { dataVersion?: string; attribution?: string } };
    };
    expect(manifest.upstream?.['Qwert-ly/xtext']?.dataVersion).toBe('26.11.21');
    expect(manifest.upstream?.['Qwert-ly/xtext']?.attribution).toContain('Nulll');

    const pbocPath = path.resolve(process.cwd(), 'public/vocal-tract/assets/mc-qieyun-v1/char-schemes/pboc.tsv.gz');
    const lines = zlib.gunzipSync(fs.readFileSync(pbocPath)).toString('utf8').split(/\r?\n/).slice(1);
    const firstReading = new Map<string, string>();
    for (const line of lines) {
      if (!line) continue;
      const [ch, , ipa] = line.split('\t');
      if (ch && ipa && !firstReading.has(ch)) firstReading.set(ch, ipa);
    }
    const expected: Record<string, string> = {
      '父': 'baʔ',
      '行': 'ɡˤraŋ',
      '說': 'l̥ot̚',
      '食': 'mlək̚',
      '樂': 'rˤawk̚',
      '從': 'dzoŋ',
      '難': 'nˤar',
      '惡': 'ʔˤak̚',
      '易': 'lek̚',
      '長': 'draŋ',
      '重': 'droŋʔ',
      '數': 'sroh',
      '隰': 'sləp̚',
      '有': 'wəʔ',
      '萇': 'draŋ',
      '楚': 'tsʰraʔ',
    };
    for (const [ch, ipa] of Object.entries(expected)) {
      expect(firstReading.get(ch), ch).toBe(ipa);
    }
  });
});
