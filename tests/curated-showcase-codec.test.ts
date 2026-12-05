import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  CURATED_NARROW_IPA_DEMO_ID,
  CURATED_ZHIHU_SHOWCASE,
} from '../src/editions/hackathon/curated-zhihu-showcase';
import {
  serializeShowcaseTs,
  validateShowcaseDocument,
} from '../scripts/curated-showcase-codec';

describe('curated-showcase-codec', () => {
  it('validates and round-trips the repository curated-zhihu-showcase.ts cleanly', () => {
    const validation = validateShowcaseDocument({
      demoId: CURATED_NARROW_IPA_DEMO_ID,
      items: CURATED_ZHIHU_SHOWCASE,
    });
    expect(validation.ok).toBe(true);
    if (!validation.ok) return;

    const generated = serializeShowcaseTs(validation.data);
    const onDisk = readFileSync(
      resolve(process.cwd(), 'src/editions/hackathon/curated-zhihu-showcase.ts'),
      'utf8',
    ).replace(/\r\n/g, '\n');

    expect(generated.trimEnd()).toBe(onDisk.trimEnd());
  });

  it('escapes quotes, backslashes, and splits paragraphs cleanly', () => {
    const ts = serializeShowcaseTs({
      demoId: 'curated:test-a',
      items: [
        {
          id: 'curated:test-a',
          title: "Test 'quote' & \\slash\\",
          author: 'Tester',
          voteupCount: 42,
          type: 'answer',
          origin: 'link',
          url: 'https://www.zhihu.com/question/123456',
          summary: '第一段 [swan⁵¹]\r\n\r\n第二段 [swɒn]',
        },
      ],
    });

    expect(ts).toContain("export const CURATED_NARROW_IPA_DEMO_ID = 'curated:test-a';");
    expect(ts).toContain('id: CURATED_NARROW_IPA_DEMO_ID,');
    expect(ts).toContain("title: 'Test \\'quote\\' & \\\\slash\\\\',");
    expect(ts).toContain('voteupCount: 42,');
    expect(ts).toContain("].join('\\n\\n'),");
  });

  it('rejects invalid payloads with clear Chinese errors', () => {
    expect(validateShowcaseDocument({ items: [] }).ok).toBe(false);

    const badId = validateShowcaseDocument({
      items: [
        {
          id: 'bad-id',
          title: '标题',
          author: '作者',
          voteupCount: null,
          type: 'article',
          origin: 'link',
          url: '',
          summary: '正文',
        },
      ],
    });
    expect(badId.ok).toBe(false);

    const duplicateId = validateShowcaseDocument({
      items: [
        {
          id: 'curated:dup',
          title: '一',
          author: 'A',
          voteupCount: null,
          type: 'article',
          origin: 'link',
          url: '',
          summary: '正文一',
        },
        {
          id: 'curated:dup',
          title: '二',
          author: 'B',
          voteupCount: null,
          type: 'article',
          origin: 'link',
          url: '',
          summary: '正文二',
        },
      ],
    });
    expect(duplicateId.ok).toBe(false);

    const badUrl = validateShowcaseDocument({
      items: [
        {
          id: 'curated:bad-url',
          title: '一',
          author: 'A',
          voteupCount: null,
          type: 'article',
          origin: 'link',
          url: 'javascript:alert(1)',
          summary: '正文',
        },
      ],
    });
    expect(badUrl.ok).toBe(false);
  });
});
