import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { artworkCell, controlArtwork, surfaceArtworkRows } from '../src/components/common/toolbar-artwork';
import { BUILTIN_SKINS } from '../src/styles/skin-registry';
import { WORKBENCH_NAV_ITEMS } from '../src/data/workbench-nav';

describe('painted surface artwork', () => {
  it('resolves both masks for every workbench entry and mapped control', () => {
    const keys = surfaceArtworkRows.flat();
    expect(new Set(keys).size).toBe(49);
    for (const key of [...WORKBENCH_NAV_ITEMS.map(item => item.artwork), ...Object.values(controlArtwork)]) {
      expect(artworkCell(key), key).toBeDefined();
    }
    expect(artworkCell('github')).toEqual({
      '--glyph-x': (500 / 6) + '%',
      '--glyph-tone-y': (300 / 13) + '%',
      '--glyph-ink-y': (1000 / 13) + '%',
    });
    expect(artworkCell('unknown')).toBeUndefined();
  });

  it('ships distinct glyph sheets and sound studies for every registered skin', () => {
    for (const suffix of ['', '-study']) {
      const hashes = BUILTIN_SKINS.map(({ id }) => {
        const data = readFileSync('src/assets/surface-art/' + id + suffix + '.webp');
        expect(data.toString('ascii', 8, 12)).toBe('WEBP');
        return createHash('sha256').update(data).digest('hex');
      });
      expect(new Set(hashes).size).toBe(BUILTIN_SKINS.length);
    }
  });
});
