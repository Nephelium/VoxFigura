import { describe, expect, it } from 'vitest';
import creditsCatalog from '../website/credits/data/credits-catalog.json';
import { METHOD_REFERENCES } from '../src/data/references';
import { APP_REFERENCE_META } from '../src/data/references-app-meta';
import { editionReferences } from '../src/editions/public';

const LEGACY_MODULE_PATTERN = /^(?:M\d{2}|P\d{2}(?:-.+)?|shared-runtime)$/;
const LEGACY_CODE_IN_ID_OR_NOTE = /\b(?:M(?!33\b)\d{2}|P\d{2})\b/;
const HAN_RE = /[\u4E00-\u9FFF]/;
const SIMPLIFIED_ONLY_RE = /[这们请选设录导频键档显删闭载输换览错败钮页项仅备获编编辑栏标图语词读调压为从让给该]/;

describe('method references unified catalog parity, module classification, and sorting', () => {
  it('maintains strict 1-to-1 parity with website/credits/data/credits-catalog.json', () => {
    const catalogIds = creditsCatalog.items.map((i) => i.id);
    const baseIds = METHOD_REFERENCES.map((r) => r.id);
    const metaIds = Object.keys(APP_REFERENCE_META);

    expect(editionReferences.length).toBe(0);
    expect(catalogIds.length).toBeGreaterThanOrEqual(149);
    expect(METHOD_REFERENCES.length).toBe(catalogIds.length);
    expect(new Set(baseIds).size).toBe(catalogIds.length);
    expect(new Set(baseIds)).toEqual(new Set(catalogIds));
    expect(new Set(metaIds)).toEqual(new Set(catalogIds));
  });

  it('enforces trilingual purity, BibTeX year, and GB/T 7714 tags across the unified catalog', () => {
    for (const item of creditsCatalog.items) {
      expect(item.bibtex, `${item.id} BibTeX must include year`).toMatch(/\byear\s*=/);
      expect(item.citation, `${item.id} citation must not use bare [OL] or non-standard [DS/...]`).not.toMatch(
        /\[OL\]|\[DS\//,
      );
      for (const field of ['title', 'authors', 'role'] as const) {
        const tri = item[field];
        expect(tri['zh-CN'].trim().length, `${item.id}.${field}.zh-CN non-empty`).toBeGreaterThan(0);
        expect(tri.en.trim().length, `${item.id}.${field}.en non-empty`).toBeGreaterThan(0);
        expect(tri.ja.trim().length, `${item.id}.${field}.ja non-empty`).toBeGreaterThan(0);
        expect(tri.en, `${item.id}.${field}.en must not leak Han characters`).not.toMatch(HAN_RE);
        expect(tri.ja, `${item.id}.${field}.ja must not leak Simplified Chinese`).not.toMatch(SIMPLIFIED_ONLY_RE);
      }
    }
  });

  it('maps every entry to VoxFigura modules with no legacy Mxx/Pxx tags or IDs', () => {
    for (const ref of [...METHOD_REFERENCES, ...editionReferences]) {
      expect(ref.modules.length, `${ref.id} should belong to at least one module`).toBeGreaterThan(0);
      expect(ref.id, `${ref.id} should not keep legacy Mxx/Pxx prefix`).not.toMatch(LEGACY_CODE_IN_ID_OR_NOTE);
      expect(ref.reference_note, `${ref.id} note should not mention legacy Mxx/Pxx`).not.toMatch(
        LEGACY_CODE_IN_ID_OR_NOTE,
      );
      for (const mod of ref.modules) {
        expect(mod, `${ref.id} still has legacy module tag ${mod}`).not.toMatch(LEGACY_MODULE_PATTERN);
      }
      expect(typeof ref.importance, `${ref.id} should have numeric importance`).toBe('number');
    }
  });

  it('sorts METHOD_REFERENCES and any module subset in descending importance order', () => {
    for (let i = 1; i < METHOD_REFERENCES.length; i += 1) {
      expect(METHOD_REFERENCES[i - 1].importance ?? 0).toBeGreaterThanOrEqual(
        METHOD_REFERENCES[i].importance ?? 0,
      );
    }

    const modules = new Set(METHOD_REFERENCES.flatMap((r) => r.modules));
    for (const mod of modules) {
      const subset = METHOD_REFERENCES.filter((r) => r.modules.includes(mod));
      expect(subset.length).toBeGreaterThan(0);
      for (let i = 1; i < subset.length; i += 1) {
        expect(subset[i - 1].importance ?? 0).toBeGreaterThanOrEqual(subset[i].importance ?? 0);
      }
    }
  });
});
