import { describe, expect, it } from 'vitest';
import { existsSync } from 'node:fs';
import { open as fsOpen } from 'node:fs/promises';
import { resolve } from 'node:path';
import {
  Sqlite3Fts5Reader,
  type RandomAccessSource,
} from '@/lisao-lab/sqlite3-fts5-reader';
import {
  containsNonPulmonic,
  LexiconHub,
  normalizeModernRetroflexR,
  parseCustomSentence,
} from '@/lisao-lab/lexicon-hub';

async function openNodeFileRandomAccess(filePath: string): Promise<RandomAccessSource> {
  const fh = await fsOpen(filePath, 'r');
  const st = await fh.stat();
  return {
    size: st.size,
    async read(offset: number, length: number): Promise<Uint8Array> {
      const end = Math.min(st.size, offset + length);
      const len = Math.max(0, end - offset);
      const buf = new Uint8Array(len);
      if (len > 0) {
        await fh.read(buf, 0, len, offset);
      }
      return buf;
    },
    async close() {
      await fh.close();
    },
  };
}

describe('lisao-lab lexicon hub & pure-TS SQLite3 FTS5 reader', () => {
  it('parses custom Chinese sentences with punctuation pauses and caps length cleanly', () => {
    const p = parseCustomSentence('  床前明月光，疑是地上霜！ ');
    expect(p.hanChars.join('')).toBe('床前明月光疑是地上霜');
    expect(p.tokens.filter((t) => t.type === 'punct').map((t) => t.char)).toEqual(['，', '！']);
    expect(p.tokens[5]).toMatchObject({ type: 'punct', char: '，', pauseAfterMs: 220 });
  });

  it('normalizes modern sinological /r/ to retroflex ɻ in synthIpa only while preserving faithful displayIpa and genuine trill systems', () => {
    expect(normalizeModernRetroflexR('ər˧˥', 'ər˧˥', false)).toEqual({
      displayIpa: 'ər˧˥',
      synthIpa: 'əɻ˧˥',
      fixed: true,
    });
    expect(normalizeModernRetroflexR('rən˧˥', 'rən˧˥', false, '五屯話')).toEqual({
      displayIpa: 'rən˧˥',
      synthIpa: 'rən˧˥',
      fixed: false,
    });
    expect(normalizeModernRetroflexR('rən˧˥', 'rən˧˥', false, '東干話')).toEqual({
      displayIpa: 'rən˧˥',
      synthIpa: 'rən˧˥',
      fixed: false,
    });
    expect(normalizeModernRetroflexR('ra˧˧', 'ra˧˧', false, '大理白语')).toEqual({
      displayIpa: 'ra˧˧',
      synthIpa: 'ra˧˧',
      fixed: false,
    });
    expect(normalizeModernRetroflexR('ɡraːɡs', 'ɡraːɡs', true)).toEqual({
      displayIpa: 'ɡraːɡs',
      synthIpa: 'ɡraːɡs',
      fixed: false,
    });
    expect(containsNonPulmonic('ɗai˧˧')).toBe(true);
    expect(containsNonPulmonic('tai˧˧')).toBe(false);
  });

  it('screens built-in compliant open-source historical & dialect schemes with zero upload', async () => {
    const hub = new LexiconHub('/');
    const res = await hub.screenSentence('床前明月光，疑是地上霜');
    expect(res.historicalCount).toBeGreaterThanOrEqual(14);
    expect(res.dialectCount).toBeGreaterThanOrEqual(5);
    expect(res.items.some((it) => it.id === 'builtin_hist_pboc' && it.title === '知乎新派上古')).toBe(true);
    expect(res.items.some((it) => it.id === 'builtin_hist_polyhedron' && it.seal === 'Polyhedron 2022')).toBe(true);
    expect(res.items.some((it) => it.id === 'builtin_hist_polyhedron-2014' && it.seal === 'Polyhedron 2014')).toBe(true);
    expect(res.items.find((it) => it.id === 'builtin_hist_high-tang')?.subtitle).toContain('unt');
    expect(res.items.find((it) => it.id === 'builtin_hist_mid-tang')?.subtitle).toContain('unt');
    expect(res.items.find((it) => it.id === 'builtin_hist_n-song')?.subtitle).toContain('unt');
    expect(res.items.find((it) => it.id === 'builtin_hist_mongol')?.subtitle).toContain('unt 2023');
    expect(res.items.find((it) => it.id === 'builtin_hist_zhongyuan')?.subtitle).toContain('unt 2021');
    expect(res.items.find((it) => it.id === 'builtin_hist_onp')?.subtitle).toContain('307587');
    expect(res.items.some((it) => it.id === 'builtin_dia_mandarin')).toBe(true);
    expect(res.items.some((it) => it.id === 'builtin_dia_yue_hk')).toBe(true);
    for (const item of res.items) {
      expect(item.syllables.length).toBe(10);
      for (const s of item.syllables) {
        expect(containsNonPulmonic(s.displayIpa)).toBe(false);
        expect(containsNonPulmonic(s.synthIpa)).toBe(false);
        expect(s.candidates.length).toBeGreaterThanOrEqual(1);
        expect(s.candidates[0].displayIpa).toBe(s.displayIpa);
        expect(s.candidates[0].synthIpa).toBe(s.synthIpa);
        expect(s.candidates[0].ipa).toBe(s.synthIpa);
        expect(s.candidates[0].toneLevels).toBe(s.toneLevels);
        for (const c of s.candidates) {
          expect(c.displayIpa).toBeTruthy();
          expect(c.synthIpa).toBeTruthy();
          expect(containsNonPulmonic(c.displayIpa!)).toBe(false);
          expect(containsNonPulmonic(c.synthIpa!)).toBe(false);
          if (!item.isNaturalIntonation) {
            expect(c.toneLevels.length).toBeGreaterThan(0);
          }
        }
        if (!item.isNaturalIntonation) {
          expect(s.toneLevels.length).toBeGreaterThan(0);
        }
      }
    }
    const mandarin = res.items.find((it) => it.id === 'builtin_dia_mandarin');
    expect(mandarin).toBeDefined();
    // '明' (index 2) has lexical + neutral-tone variants in Standard Mandarin ipa-data.json
    expect(mandarin!.syllables[2].char).toBe('明');
    expect(mandarin!.syllables[2].candidates.length).toBeGreaterThan(1);
    const polyhedron = res.items.find((it) => it.id === 'builtin_hist_polyhedron');
    expect(polyhedron).toBeDefined();
    // '上' (index 8) has rising/departing polyphone readings in Qieyun/Guangyun
    expect(polyhedron!.syllables[8].char).toBe('上');
    expect(polyhedron!.syllables[8].candidates.length).toBeGreaterThan(1);
  }, 30_000);

  const localDbPath = resolve(process.cwd(), '.cache/external-lexicons/mcpdict/mcpdict.db');
  it.skipIf(!existsSync(localDbPath))(
    'reads real 543 MiB mcpdict.db via pure-TS SQLite3+FTS5 with bit-exact parity and fast screening',
    async () => {
      const src = await openNodeFileRandomAccess(localDbPath);
      const reader = await Sqlite3Fts5Reader.open(src);
      try {
        expect(reader.hasMcpDictTables()).toBe(true);
        const infoRows = await reader.readAllInfoRows();
        expect(infoRows.length).toBe(3485);

        const docidsLu = await reader.lookupFts5Col0Docids('路');
        expect(docidsLu.length).toBe(3492);
        const exactLu = await reader.lookupExactWordRows('路');
        expect(exactLu.length).toBe(3492);

        const hub = new LexiconHub('/');
        const state = await hub.attachMcpDictReader(reader, {
          fileName: 'mcpdict.db',
          sourceKind: 'db',
        });
        expect(state.loaded).toBe(true);
        expect(state.totalVarieties).toBeGreaterThan(2000);

        const screened = await hub.screenSentence('路漫漫其修远兮，吾将上下而求索');
        expect(screened.mcpdictLoaded).toBe(true);
        expect(screened.items.length).toBeGreaterThan(750);
        expect(screened.historicalCount).toBeGreaterThanOrEqual(30);
        expect(screened.dialectCount).toBeGreaterThan(750);
        expect(screened.mcpdictCount).toBeGreaterThan(750);
        expect(screened.excludedNonPulmonic).toBeGreaterThanOrEqual(5);
        expect(screened.elapsedMs).toBeLessThan(3000);

        // Verify Standard Mandarin polyphone '将' (index 8: jiāng / jiàng)
        const mandarinLisao = screened.items.find((it) => it.id === 'builtin_dia_mandarin');
        expect(mandarinLisao).toBeDefined();
        expect(mandarinLisao!.syllables[8].char).toBe('将');
        expect(mandarinLisao!.syllables[8].candidates.length).toBeGreaterThan(1);

        let polyphoneVarieties = 0;
        let dualIpaDiffCount = 0;
        for (const item of screened.items) {
          expect(item.syllables.length).toBe(14);
          let hasPolyphone = false;
          for (const s of item.syllables) {
            expect(containsNonPulmonic(s.displayIpa)).toBe(false);
            expect(containsNonPulmonic(s.synthIpa)).toBe(false);
            expect(s.candidates.length).toBeGreaterThanOrEqual(1);
            expect(s.candidates[0].displayIpa).toBe(s.displayIpa);
            expect(s.candidates[0].synthIpa).toBe(s.synthIpa);
            expect(s.candidates[0].ipa).toBe(s.synthIpa);
            expect(s.candidates[0].toneLevels).toBe(s.toneLevels);
            if (s.displayIpa !== s.synthIpa) dualIpaDiffCount++;
            if (s.candidates.length > 1) hasPolyphone = true;
            for (const c of s.candidates) {
              expect(c.displayIpa).toBeTruthy();
              expect(c.synthIpa).toBeTruthy();
              expect(containsNonPulmonic(c.displayIpa!)).toBe(false);
              expect(containsNonPulmonic(c.synthIpa!)).toBe(false);
              if (!item.isNaturalIntonation) {
                expect(c.toneLevels.length).toBeGreaterThan(0);
              }
            }
            if (!item.isNaturalIntonation) {
              expect(s.toneLevels.length).toBeGreaterThan(0);
            }
          }
          if (hasPolyphone) polyphoneVarieties++;
        }
        expect(polyphoneVarieties).toBeGreaterThan(200);
        expect(dualIpaDiffCount).toBeGreaterThan(100);

        // Verify faithful displayIpa vs normalized synthIpa on Baxter-Sagart OC ('路' = Cə.rˤak-s -> rˤaks)
        const baisha = screened.items.find((it) => it.source === 'mcpdict' && it.subtitle.includes('白一平'));
        expect(baisha).toBeDefined();
        expect(baisha!.syllables[0].displayIpa).toContain('Cə.rˤak-s');
        expect(baisha!.syllables[0].synthIpa).toBe('rˤaks');
        expect(baisha!.syllables[0].synthIpa).not.toContain('̚');

        // Verify historical MCPDict entries carry explicit author/transcriber attributions
        const xiru = screened.items.find((it) => it.subtitle.includes('西儒耳目资'));
        expect(xiru?.subtitle).toContain('金尼阁');
        expect(xiru?.subtitle).toContain('unt');
        const jingyin = screened.items.find((it) => it.subtitle.includes('荆音韵汇'));
        expect(jingyin?.subtitle).toContain('黄河');

        // Verify modern /r/ -> ɻ keeps displayIpa faithful while fixing synthIpa
        const retroflexSyl = screened.items
          .filter((it) => it.kind === 'dialect')
          .flatMap((it) => it.syllables)
          .find((s) => s.retroflexFixed);
        expect(retroflexSyl).toBeDefined();
        expect(retroflexSyl!.displayIpa).toContain('r');
        expect(retroflexSyl!.synthIpa).toContain('ɻ');

        // Screen a second classic poem sentence and verify fast runtime (< 3s) & polyphone preservation
        const screened2 = await hub.screenSentence('床前明月光，疑是地上霜');
        expect(screened2.mcpdictLoaded).toBe(true);
        expect(screened2.items.length).toBeGreaterThan(1500);
        expect(screened2.historicalCount).toBeGreaterThanOrEqual(30);
        expect(screened2.dialectCount).toBeGreaterThan(1500);
        expect(screened2.excludedNonPulmonic).toBeGreaterThanOrEqual(10);
        expect(screened2.elapsedMs).toBeLessThan(3000);
        for (const item of screened2.items) {
          expect(item.syllables.length).toBe(10);
          for (const s of item.syllables) {
            expect(containsNonPulmonic(s.displayIpa)).toBe(false);
            expect(containsNonPulmonic(s.synthIpa)).toBe(false);
            expect(s.candidates.length).toBeGreaterThanOrEqual(1);
            expect(s.candidates[0].displayIpa).toBe(s.displayIpa);
            expect(s.candidates[0].synthIpa).toBe(s.synthIpa);
            expect(s.candidates[0].ipa).toBe(s.synthIpa);
            for (const c of s.candidates) {
              expect(c.displayIpa).toBeTruthy();
              expect(c.synthIpa).toBeTruthy();
              expect(containsNonPulmonic(c.displayIpa!)).toBe(false);
              expect(containsNonPulmonic(c.synthIpa!)).toBe(false);
              if (!item.isNaturalIntonation) {
                expect(c.toneLevels.length).toBeGreaterThan(0);
              }
            }
          }
        }
      } finally {
        await reader.close();
      }
    },
    60_000,
  );
});
