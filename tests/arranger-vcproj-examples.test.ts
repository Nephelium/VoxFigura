import { readFileSync, statSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { validateProject } from '@vocalcut/core';
import {
  ARRANGER_EXAMPLES,
  biShangGuanExample,
  extractArrangementStateFromVcproj,
  guanShanJiuExample,
} from '@/components/studio/arranger-examples';

const EXAMPLES_DIR = resolve(process.cwd(), 'public', 'examples');

describe('Built-in .vcproj multi-track arranger examples', () => {
  const specs = [
    { spec: guanShanJiuExample, expectedParts: 10, expectedBpm: 84, expectedTonic: 'C3' },
    { spec: biShangGuanExample, expectedParts: 6, expectedBpm: 68, expectedTonic: 'F3' },
  ];

  it('registers both multi-track project examples in ARRANGER_EXAMPLES', () => {
    const ids = ARRANGER_EXAMPLES.map((item) => item.id);
    expect(ids).toContain('guanshanjiu');
    expect(ids).toContain('bishangguan');
  });

  for (const { spec, expectedParts, expectedBpm, expectedTonic } of specs) {
    it(`loads and validates ${spec.vcprojFile} under 2 MiB`, () => {
      expect(spec.vcprojFile).toBeTruthy();
      const fullPath = resolve(EXAMPLES_DIR, spec.vcprojFile!);
      const stats = statSync(fullPath);
      expect(stats.size).toBeGreaterThan(1024);
      expect(stats.size).toBeLessThan(2 * 1024 * 1024);

      const parsed = JSON.parse(readFileSync(fullPath, 'utf8')) as unknown;
      const schemaResult = validateProject(parsed);
      expect(schemaResult.ok).toBe(true);

      const state = extractArrangementStateFromVcproj(parsed);
      expect(state).not.toBeNull();
      expect(state!.bpm).toBe(expectedBpm);
      expect(state!.tonic).toBe(expectedTonic);
      expect(Array.isArray(state!.parts)).toBe(true);
      expect((state!.parts as unknown[]).length).toBe(expectedParts);
    });
  }

  it('rejects malformed payloads cleanly in extractArrangementStateFromVcproj', () => {
    expect(extractArrangementStateFromVcproj(null)).toBeNull();
    expect(extractArrangementStateFromVcproj({})).toBeNull();
    expect(extractArrangementStateFromVcproj({ arrangements: { a: { version: 1, state: { parts: [{}], bpm: 90 } } } })).toBeNull();
    expect(extractArrangementStateFromVcproj({ arrangements: { a: { version: 2, state: { parts: [], bpm: 90 } } } })).toBeNull();
  });
});
