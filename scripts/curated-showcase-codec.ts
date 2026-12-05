export type CuratedContentType = 'article' | 'answer' | 'question';
export type CuratedContentOrigin = 'link' | 'search' | 'answers' | 'hot';

export interface CuratedShowcaseItem {
  id: string;
  title: string;
  author: string;
  voteupCount: number | null;
  type: CuratedContentType;
  origin: CuratedContentOrigin;
  url: string;
  summary: string;
}

export interface CuratedShowcaseDocument {
  demoId: string;
  items: CuratedShowcaseItem[];
}

export type ShowcaseValidationResult =
  | { ok: true; data: CuratedShowcaseDocument }
  | { ok: false; error: string };

const VALID_TYPES = new Set<CuratedContentType>(['article', 'answer', 'question']);
const VALID_ORIGINS = new Set<CuratedContentOrigin>(['link', 'search', 'answers', 'hot']);
const CURATED_ID_PATTERN = /^curated:[a-z0-9][a-z0-9:_-]{0,79}$/i;
const MAX_ITEMS = 100;

export function normalizeParagraphText(raw: string): string {
  return raw
    .replace(/\r\n?/g, '\n')
    .split(/\n{2,}/)
    .map((paragraph) => paragraph.trim())
    .filter((paragraph) => paragraph.length > 0)
    .join('\n\n');
}

export function validateShowcaseDocument(raw: unknown): ShowcaseValidationResult {
  if (!raw || typeof raw !== 'object') {
    return { ok: false, error: '请求体必须为 JSON 对象。' };
  }
  const input = raw as { demoId?: unknown; items?: unknown };
  if (!Array.isArray(input.items) || input.items.length === 0) {
    return { ok: false, error: '至少需要保留 1 条内置示例内容。' };
  }
  if (input.items.length > MAX_ITEMS) {
    return { ok: false, error: `内置示例条目数不能超过 ${MAX_ITEMS} 条。` };
  }

  const items: CuratedShowcaseItem[] = [];
  const seenIds = new Set<string>();

  for (let index = 0; index < input.items.length; index++) {
    const entry = input.items[index];
    const rowLabel = `第 ${index + 1} 条`;
    if (!entry || typeof entry !== 'object') {
      return { ok: false, error: `${rowLabel}格式不正确。` };
    }
    const obj = entry as Record<string, unknown>;

    const id = typeof obj.id === 'string' ? obj.id.trim() : '';
    if (!CURATED_ID_PATTERN.test(id)) {
      return {
        ok: false,
        error: `${rowLabel}的 ID「${id || '空'}」不合法，必须以 curated: 开头，后接英文、数字、连字符或下划线。`,
      };
    }
    if (seenIds.has(id)) {
      return { ok: false, error: `${rowLabel}的 ID「${id}」与前面条目重复。` };
    }
    seenIds.add(id);

    const title = typeof obj.title === 'string' ? obj.title.trim() : '';
    if (!title) {
      return { ok: false, error: `${rowLabel}的标题不能为空。` };
    }
    if (title.length > 240) {
      return { ok: false, error: `${rowLabel}的标题不能超过 240 字。` };
    }

    const author = typeof obj.author === 'string' ? obj.author.trim() : '';
    if (author.length > 100) {
      return { ok: false, error: `${rowLabel}的作者署名不能超过 100 字。` };
    }

    const type = typeof obj.type === 'string' ? (obj.type.trim() as CuratedContentType) : 'article';
    if (!VALID_TYPES.has(type)) {
      return { ok: false, error: `${rowLabel}的内容类型只能为 article、answer 或 question。` };
    }

    const origin =
      typeof obj.origin === 'string' && obj.origin.trim()
        ? (obj.origin.trim() as CuratedContentOrigin)
        : 'link';
    if (!VALID_ORIGINS.has(origin)) {
      return { ok: false, error: `${rowLabel}的来源标记不合法。` };
    }

    let voteupCount: number | null = null;
    if (obj.voteupCount !== null && obj.voteupCount !== undefined && obj.voteupCount !== '') {
      const num = Number(obj.voteupCount);
      if (!Number.isInteger(num) || num < 0) {
        return { ok: false, error: `${rowLabel}的赞同数必须留空或填写非负整数。` };
      }
      voteupCount = num;
    }

    const url = typeof obj.url === 'string' ? obj.url.trim() : '';
    if (url) {
      try {
        const parsed = new URL(url);
        if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
          return { ok: false, error: `${rowLabel}的参考链接仅支持 http:// 或 https://。` };
        }
      } catch {
        return { ok: false, error: `${rowLabel}的参考链接不是有效的网址。` };
      }
    }

    const rawSummary = typeof obj.summary === 'string' ? obj.summary : '';
    const summary = normalizeParagraphText(rawSummary);
    if (!summary) {
      return { ok: false, error: `${rowLabel}「${title}」的正文内容不能为空。` };
    }

    items.push({
      id,
      title,
      author,
      voteupCount,
      type,
      origin,
      url,
      summary,
    });
  }

  const rawDemoId = typeof input.demoId === 'string' ? input.demoId.trim() : '';
  if (rawDemoId && !seenIds.has(rawDemoId)) {
    return { ok: false, error: `默认示例 ID「${rawDemoId}」不在当前条目列表中。` };
  }
  const demoId = rawDemoId || items[0].id;

  return { ok: true, data: { demoId, items } };
}

function escapeSingleQuotedTsString(value: string): string {
  return (
    "'" +
    value
      .replace(/\\/g, '\\\\')
      .replace(/'/g, "\\'")
      .replace(/\r/g, '\\r')
      .replace(/\n/g, '\\n')
      .replace(/\u2028/g, '\\u2028')
      .replace(/\u2029/g, '\\u2029') +
    "'"
  );
}

export function serializeShowcaseTs(doc: CuratedShowcaseDocument): string {
  const validation = validateShowcaseDocument(doc);
  if (!validation.ok) {
    throw new Error(validation.error);
  }
  const { demoId, items } = validation.data;
  const lines: string[] = [
    "import type { ZhihuHit } from './zhihu-content';",
    '',
    `export const CURATED_NARROW_IPA_DEMO_ID = ${escapeSingleQuotedTsString(demoId)};`,
    '',
    'export const CURATED_ZHIHU_SHOWCASE: ZhihuHit[] = [',
  ];

  for (const item of items) {
    const paragraphs = item.summary.split('\n\n').filter((p) => p.length > 0);
    lines.push('  {');
    lines.push(
      `    id: ${item.id === demoId ? 'CURATED_NARROW_IPA_DEMO_ID' : escapeSingleQuotedTsString(item.id)},`,
    );
    lines.push(`    title: ${escapeSingleQuotedTsString(item.title)},`);
    lines.push(`    author: ${escapeSingleQuotedTsString(item.author)},`);
    lines.push(`    voteupCount: ${item.voteupCount === null ? 'null' : String(item.voteupCount)},`);
    lines.push(`    type: ${escapeSingleQuotedTsString(item.type)},`);
    lines.push(`    origin: ${escapeSingleQuotedTsString(item.origin)},`);
    lines.push(`    url: ${escapeSingleQuotedTsString(item.url)},`);
    if (paragraphs.length > 1) {
      lines.push('    summary: [');
      for (const paragraph of paragraphs) {
        lines.push(`      ${escapeSingleQuotedTsString(paragraph)},`);
      }
      lines.push("    ].join('\\n\\n'),");
    } else {
      lines.push(`    summary: ${escapeSingleQuotedTsString(paragraphs[0] ?? '')},`);
    }
    lines.push('  },');
  }

  lines.push('];');
  lines.push('');
  return lines.join('\n');
}
