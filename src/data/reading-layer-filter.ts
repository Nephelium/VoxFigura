/**
 * Reading-layer tag extraction, summary inspection, and linguistically safe candidate filtering.
 *
 * Designed first for osfans/MCPDict (literary/colloquial `=`/`-`, oral/written `\`/`/`,
 * alternate/vulgar/xundu/uncertain `+`/`*`/`@`/`?`, plus parenthetical era/stratum notes
 * such as 老派 / 新派 / 文读 / 白读), while keeping tag IDs open-ended so future BYOD
 * dialect tables (e.g. GonnyuGeneralIME) plug into the exact same storage and filter bar.
 */

export const CANONICAL_READING_TAGS = [
  'wen',
  'bai',
  'written',
  'colloquial',
  'old',
  'new',
  'alt',
  'vulgar',
  'xundu',
  'uncertain',
] as const;

export type CanonicalReadingTag = (typeof CANONICAL_READING_TAGS)[number];

export const EXCLUDABLE_CANONICAL_TAGS: readonly CanonicalReadingTag[] = [
  'alt',
  'vulgar',
  'xundu',
  'uncertain',
];

export type ReadingRegisterPref = 'all' | 'wen' | 'bai';
export type ReadingEraPref = 'all' | 'old' | 'new';

export interface UserLexiconReadingMeta {
  /** Normalized synthesis IPA matching `entry.ipaJoined` or an item of `entry.altIpas`. */
  ipa: string;
  /** Canonical layer tag IDs (e.g. `wen`, `bai`, `old`, `new`, `alt`) or custom tags. */
  tags?: string[];
  /** Optional short human-readable gloss (excluding technical cleaner boilerplate). */
  note?: string;
}

export interface ReadingLayerFilter {
  register: ReadingRegisterPref;
  era: ReadingEraPref;
  /**
   * When true (default), drop opposing-layer readings (e.g. hide colloquial when Literary is
   * selected) whenever the same character has a preferred or unmarked reading; automatically
   * falls back if every reading of the character belongs to the opposing layer.
   */
  hideOpposing: boolean;
  /** Canonical or custom tags to filter out whenever another candidate exists. */
  excludeTags: string[];
  /** Optional custom tags to prioritize ahead of unmarked readings. */
  preferTags?: string[];
}

export interface BookReadingTagSummary {
  totalTaggedEntries: number;
  hasRegisterAxis: boolean;
  hasEraAxis: boolean;
  counts: Record<string, number>;
  availableExcludeTags: CanonicalReadingTag[];
  customTags: string[];
}

export const DEFAULT_READING_LAYER_FILTER: Readonly<ReadingLayerFilter> = Object.freeze({
  register: 'all',
  era: 'all',
  hideOpposing: true,
  excludeTags: [],
});

export const MCPDICT_VARIANT_CODE_TO_TAG: Readonly<Record<string, CanonicalReadingTag>> = Object.freeze({
  '=': 'wen',
  '-': 'bai',
  '\\': 'colloquial',
  '/': 'written',
  '+': 'alt',
  '*': 'vulgar',
  '@': 'xundu',
  '?': 'uncertain',
});

const CANONICAL_TAG_SET = new Set<string>(CANONICAL_READING_TAGS);

const TECHNICAL_NOTE_PREFIX_RE = /^(?:原式|原调值|原調值|多调值|多調值|连读|連讀|未定义调类|未定義調類|变调|變調|又音)[:：]/u;
const PURE_TONE_NOTE_RE = /^(?:[阴陰阳陽]?[平上去入][声聲]?|轻声|輕聲|调值|調值)$/u;

/** Single-char exact layer tokens inside MCPDict parenthetical notes. */
const SINGLE_CHAR_NOTE_TAG: Readonly<Record<string, CanonicalReadingTag>> = {
  文: 'wen',
  白: 'bai',
  老: 'old',
  旧: 'old',
  舊: 'old',
  新: 'new',
  又: 'alt',
  俗: 'vulgar',
  训: 'xundu',
  訓: 'xundu',
  口: 'colloquial',
  书: 'written',
  書: 'written',
};

/** Safe two-character layer combinations (never matching common example words like 老人 / 新年 / 白菜 / 文章). */
const TWO_CHAR_COMBO_TAGS: Readonly<Record<string, readonly CanonicalReadingTag[]>> = {
  老文: ['old', 'wen'],
  老白: ['old', 'bai'],
  新文: ['new', 'wen'],
  新白: ['new', 'bai'],
  旧文: ['old', 'wen'],
  舊文: ['old', 'wen'],
  旧白: ['old', 'bai'],
  舊白: ['old', 'bai'],
  文老: ['wen', 'old'],
  白老: ['bai', 'old'],
  文新: ['wen', 'new'],
  白新: ['bai', 'new'],
  文旧: ['wen', 'old'],
  文舊: ['wen', 'old'],
  白旧: ['bai', 'old'],
  白舊: ['bai', 'old'],
  又文: ['alt', 'wen'],
  又白: ['alt', 'bai'],
  文又: ['wen', 'alt'],
  白又: ['bai', 'alt'],
  老又: ['old', 'alt'],
  新又: ['new', 'alt'],
  俗白: ['vulgar', 'bai'],
  白俗: ['bai', 'vulgar'],
  老俗: ['old', 'vulgar'],
  次文: ['wen'],
  次白: ['bai'],
  古文: ['old', 'wen'],
  今文: ['new', 'wen'],
  古白: ['old', 'bai'],
  今白: ['new', 'bai'],
};

const MULTI_CHAR_NOTE_PATTERNS: ReadonlyArray<readonly [RegExp, CanonicalReadingTag]> = [
  [/文[读讀音]|[读讀][书書]音|文言音?/u, 'wen'],
  [/白[读讀音]|[话話]音|白[话話]音?/u, 'bai'],
  [/老派|老[读讀音]|旧派|舊派|旧[读讀音]|舊[读讀音]|古[读讀音]|[传傳][统統][读讀音]/u, 'old'],
  [/新派|新[读讀音]|青派|青年[读讀音]?|少派/u, 'new'],
  [/又[读讀音]|亦[读讀音]|或[读讀音]/u, 'alt'],
  [/俗[读讀音]/u, 'vulgar'],
  [/[训訓][读讀音]/u, 'xundu'],
  [/口[语語]音?/u, 'colloquial'],
  [/[书書]面[语語音]?/u, 'written'],
  [/存疑|待考/u, 'uncertain'],
];

const PURE_MULTI_LAYER_SEG_RE =
  /^(?:老派|新派|旧派|舊派|青派|青年|少派|[传傳][统統]|文[读讀音]?|白[读讀音]?|[读讀][书書]音|[话話]音|老[读讀音]?|新[读讀音]?|旧[读讀音]?|舊[读讀音]?|古[读讀音]|又[读讀音]?|亦[读讀音]|或[读讀音]|俗[读讀音]?|[训訓][读讀音]?|口[语語]音?|[书書]面[语語音]?|存疑|待考|次文|次白)+$/u;

function pushUniqueTag(list: string[], tag: string): void {
  const clean = tag.trim();
  if (clean && !list.includes(clean)) {
    list.push(clean);
  }
}

/**
 * Extract canonical reading-layer tags from an MCPDict parenthetical note string,
 * avoiding false positives on ordinary example phrases such as `白菜`, `老人`, `新年`, `文章`.
 * Returns both the extracted canonical tags and any remaining human gloss text.
 */
export function extractReadingTagsFromNote(rawNote: string): { tags: string[]; gloss: string } {
  const text = (rawNote || '').trim();
  if (!text) return { tags: [], gloss: '' };

  const tags: string[] = [];
  const keptSegments: string[] = [];
  const segments = text
    .split(/[,，、;；·\s/]+/u)
    .map((s) => s.trim())
    .filter(Boolean);

  for (const seg of segments) {
    if (TECHNICAL_NOTE_PREFIX_RE.test(seg) || PURE_TONE_NOTE_RE.test(seg)) {
      continue;
    }

    const single = SINGLE_CHAR_NOTE_TAG[seg];
    if (single) {
      pushUniqueTag(tags, single);
      continue;
    }

    const combo = TWO_CHAR_COMBO_TAGS[seg];
    if (combo) {
      for (const t of combo) pushUniqueTag(tags, t);
      continue;
    }

    let matchedExplicit = false;
    for (const [re, tag] of MULTI_CHAR_NOTE_PATTERNS) {
      if (re.test(seg)) {
        pushUniqueTag(tags, tag);
        matchedExplicit = true;
      }
    }

    if (matchedExplicit && PURE_MULTI_LAYER_SEG_RE.test(seg)) {
      // Pure layer label already captured structurally in `tags`; avoid duplicating in gloss.
      continue;
    }
    keptSegments.push(seg);
  }

  const gloss = keptSegments.join(' · ').slice(0, 40).trim();
  return { tags, gloss };
}

export function isCanonicalReadingTag(tag: string): tag is CanonicalReadingTag {
  return CANONICAL_TAG_SET.has(tag);
}

export function isDefaultReadingLayerFilter(filter?: ReadingLayerFilter | null): boolean {
  if (!filter) return true;
  return (
    filter.register === 'all' &&
    filter.era === 'all' &&
    filter.excludeTags.length === 0 &&
    (!filter.preferTags || filter.preferTags.length === 0)
  );
}

export function createDefaultReadingLayerFilter(): ReadingLayerFilter {
  return {
    register: 'all',
    era: 'all',
    hideOpposing: true,
    excludeTags: [],
  };
}

export function cloneReadingLayerFilter(filter?: ReadingLayerFilter | null): ReadingLayerFilter {
  if (!filter) return createDefaultReadingLayerFilter();
  return {
    register: filter.register === 'wen' || filter.register === 'bai' ? filter.register : 'all',
    era: filter.era === 'old' || filter.era === 'new' ? filter.era : 'all',
    hideOpposing: filter.hideOpposing !== false,
    excludeTags: [...new Set((filter.excludeTags ?? []).map((s) => s.trim()).filter(Boolean))],
    ...(filter.preferTags?.length
      ? { preferTags: [...new Set(filter.preferTags.map((s) => s.trim()).filter(Boolean))] }
      : {}),
  };
}

export function sanitizeReadingLayerFilter(raw: unknown): ReadingLayerFilter | undefined {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return undefined;
  const obj = raw as Record<string, unknown>;
  const register: ReadingRegisterPref =
    obj.register === 'wen' || obj.register === 'bai' ? obj.register : 'all';
  const era: ReadingEraPref =
    obj.era === 'old' || obj.era === 'new' ? obj.era : 'all';
  const hideOpposing = typeof obj.hideOpposing === 'boolean' ? obj.hideOpposing : true;
  const excludeTags = Array.isArray(obj.excludeTags)
    ? [...new Set(obj.excludeTags.filter((s): s is string => typeof s === 'string').map((s) => s.trim()).filter((s) => s.length > 0 && s.length <= 32))]
    : [];
  const preferTags = Array.isArray(obj.preferTags)
    ? [...new Set(obj.preferTags.filter((s): s is string => typeof s === 'string').map((s) => s.trim()).filter((s) => s.length > 0 && s.length <= 32))]
    : [];
  const clean: ReadingLayerFilter = {
    register,
    era,
    hideOpposing,
    excludeTags,
    ...(preferTags.length ? { preferTags } : {}),
  };
  return isDefaultReadingLayerFilter(clean) && hideOpposing ? undefined : clean;
}

export function sanitizeReadingMetaList(raw: unknown): UserLexiconReadingMeta[] | undefined {
  if (!Array.isArray(raw) || raw.length === 0) return undefined;
  const out: UserLexiconReadingMeta[] = [];
  const seen = new Set<string>();
  for (const item of raw) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) continue;
    const rec = item as Record<string, unknown>;
    const ipa = typeof rec.ipa === 'string' ? rec.ipa.trim() : '';
    if (!ipa || seen.has(ipa)) continue;
    seen.add(ipa);
    const tags = Array.isArray(rec.tags)
      ? [...new Set(rec.tags.filter((s): s is string => typeof s === 'string').map((s) => s.trim()).filter((s) => s.length > 0 && s.length <= 32))]
      : [];
    const note = typeof rec.note === 'string' ? rec.note.trim().slice(0, 80) : '';
    out.push({
      ipa,
      ...(tags.length ? { tags } : {}),
      ...(note ? { note } : {}),
    });
  }
  return out.length > 0 ? out : undefined;
}

export function readingLayerFilterSignature(filter?: ReadingLayerFilter | null): string {
  if (!filter || isDefaultReadingLayerFilter(filter)) return 'default';
  const exc = [...filter.excludeTags].sort().join(',');
  const pref = [...(filter.preferTags ?? [])].sort().join(',');
  return `${filter.register}|${filter.era}|${filter.hideOpposing ? 1 : 0}|${exc}|${pref}`;
}

export interface ReadingFilterableEntry {
  ipaJoined: string;
  altIpas?: readonly string[];
  readingMeta?: readonly UserLexiconReadingMeta[];
}

interface CandidateItem {
  ipa: string;
  tags: readonly string[];
  origIdx: number;
}

function buildEntryCandidates(entry: ReadingFilterableEntry): CandidateItem[] {
  const orderedIpas = [...new Set([entry.ipaJoined, ...(entry.altIpas ?? [])].map((s) => s.trim()).filter(Boolean))];
  if (!entry.readingMeta?.length) {
    return orderedIpas.map((ipa, origIdx) => ({ ipa, tags: [], origIdx }));
  }
  const metaByIpa = new Map<string, readonly string[]>();
  for (const m of entry.readingMeta) {
    if (m.ipa && m.tags?.length && !metaByIpa.has(m.ipa)) {
      metaByIpa.set(m.ipa, m.tags);
    }
  }
  return orderedIpas.map((ipa, origIdx) => ({
    ipa,
    tags: metaByIpa.get(ipa) ?? [],
    origIdx,
  }));
}

function hasWenTag(tags: readonly string[]): boolean {
  return tags.includes('wen') || tags.includes('written');
}

function hasBaiTag(tags: readonly string[]): boolean {
  return tags.includes('bai') || tags.includes('colloquial');
}

function hasOldTag(tags: readonly string[]): boolean {
  return tags.includes('old');
}

function hasNewTag(tags: readonly string[]): boolean {
  return tags.includes('new');
}

/**
 * Filter and prioritize pronunciation candidates of a single lexicon entry under `filter`.
 *
 * Guarantees safe linguistic fallback:
 *  - Characters without opposing tags (unmarked general readings) are always preserved.
 *  - If every candidate of a character would be excluded or belongs to the opposing layer,
 *    the character safely falls back instead of becoming empty/silent.
 */
export function filterReadingCandidates(
  entry: ReadingFilterableEntry,
  filter?: ReadingLayerFilter | null,
): string[] {
  const candidates = buildEntryCandidates(entry);
  if (candidates.length <= 1 || !filter || isDefaultReadingLayerFilter(filter)) {
    return candidates.map((c) => c.ipa);
  }

  const excludeSet = new Set(filter.excludeTags);
  const preferSet = new Set(filter.preferTags ?? []);

  const isExcluded = (c: CandidateItem): boolean =>
    excludeSet.size > 0 && c.tags.some((tag) => excludeSet.has(tag));

  const isOpposingRegister = (c: CandidateItem): boolean => {
    if (filter.register === 'wen') return hasBaiTag(c.tags) && !hasWenTag(c.tags);
    if (filter.register === 'bai') return hasWenTag(c.tags) && !hasBaiTag(c.tags);
    return false;
  };

  const isOpposingEra = (c: CandidateItem): boolean => {
    if (filter.era === 'old') return hasNewTag(c.tags) && !hasOldTag(c.tags);
    if (filter.era === 'new') return hasOldTag(c.tags) && !hasNewTag(c.tags);
    return false;
  };

  // Step 1: Remove excluded auxiliary tags (e.g. 又读 / 俗读 / 训读 / 存疑) when a non-excluded reading exists.
  let pool = candidates;
  if (excludeSet.size > 0) {
    const nonExcluded = pool.filter((c) => !isExcluded(c));
    if (nonExcluded.length > 0) pool = nonExcluded;
  }

  // Step 2: Optionally hide opposing register / era layers when non-opposing readings exist.
  if (filter.hideOpposing && (filter.register !== 'all' || filter.era !== 'all')) {
    const bothOk = pool.filter((c) => !isOpposingRegister(c) && !isOpposingEra(c));
    if (bothOk.length > 0) {
      pool = bothOk;
    } else if (filter.register !== 'all' && filter.era !== 'all') {
      const eitherOk = pool.filter((c) => !isOpposingRegister(c) || !isOpposingEra(c));
      if (eitherOk.length > 0) pool = eitherOk;
    }
  }

  // Step 3: Score & stable-sort surviving candidates.
  const scoreOf = (c: CandidateItem): number => {
    let score = 0;
    if (filter.register === 'wen') {
      if (c.tags.includes('wen')) score += 44;
      else if (c.tags.includes('written')) score += 36;
      else if (isOpposingRegister(c)) score -= 40;
    } else if (filter.register === 'bai') {
      if (c.tags.includes('bai')) score += 44;
      else if (c.tags.includes('colloquial')) score += 36;
      else if (isOpposingRegister(c)) score -= 40;
    }

    if (filter.era === 'old') {
      if (hasOldTag(c.tags)) score += 30;
      else if (isOpposingEra(c)) score -= 30;
    } else if (filter.era === 'new') {
      if (hasNewTag(c.tags)) score += 30;
      else if (isOpposingEra(c)) score -= 30;
    }

    if (preferSet.size > 0) {
      for (const tag of c.tags) {
        if (preferSet.has(tag)) score += 20;
      }
    }
    if (isExcluded(c)) score -= 15;
    return score;
  };

  return [...pool]
    .sort((a, b) => {
      const diff = scoreOf(b) - scoreOf(a);
      return diff !== 0 ? diff : a.origIdx - b.origIdx;
    })
    .map((c) => c.ipa);
}

const summaryCache = new WeakMap<Record<string, ReadingFilterableEntry>, BookReadingTagSummary>();

export function summarizeEntriesReadingTags(
  entries: Record<string, ReadingFilterableEntry> | undefined,
): BookReadingTagSummary {
  if (!entries) {
    return {
      totalTaggedEntries: 0,
      hasRegisterAxis: false,
      hasEraAxis: false,
      counts: {},
      availableExcludeTags: [],
      customTags: [],
    };
  }
  const cached = summaryCache.get(entries);
  if (cached) return cached;

  const counts: Record<string, number> = Object.create(null);
  let totalTaggedEntries = 0;
  for (const entry of Object.values(entries)) {
    const metas = entry.readingMeta;
    if (!metas?.length) continue;
    const entryTags = new Set<string>();
    for (const m of metas) {
      if (!m.tags?.length) continue;
      for (const tag of m.tags) entryTags.add(tag);
    }
    if (entryTags.size === 0) continue;
    totalTaggedEntries += 1;
    for (const tag of entryTags) {
      counts[tag] = (counts[tag] ?? 0) + 1;
    }
  }

  const hasRegisterAxis = Boolean(
    (counts.wen ?? 0) > 0 ||
    (counts.bai ?? 0) > 0 ||
    (counts.written ?? 0) > 0 ||
    (counts.colloquial ?? 0) > 0,
  );
  const hasEraAxis = Boolean((counts.old ?? 0) > 0 || (counts.new ?? 0) > 0);
  const availableExcludeTags = EXCLUDABLE_CANONICAL_TAGS.filter((tag) => (counts[tag] ?? 0) > 0);
  const customTags = Object.keys(counts)
    .filter((tag) => !CANONICAL_TAG_SET.has(tag) && counts[tag] > 0)
    .sort((a, b) => (counts[b] ?? 0) - (counts[a] ?? 0));

  const summary: BookReadingTagSummary = {
    totalTaggedEntries,
    hasRegisterAxis,
    hasEraAxis,
    counts,
    availableExcludeTags,
    customTags,
  };
  summaryCache.set(entries, summary);
  return summary;
}

export function mergeReadingTagSummaries(
  summaries: readonly BookReadingTagSummary[],
): BookReadingTagSummary {
  if (summaries.length === 0) {
    return summarizeEntriesReadingTags(undefined);
  }
  if (summaries.length === 1) return summaries[0];
  const counts: Record<string, number> = Object.create(null);
  let totalTaggedEntries = 0;
  for (const s of summaries) {
    totalTaggedEntries += s.totalTaggedEntries;
    for (const [k, v] of Object.entries(s.counts)) {
      counts[k] = (counts[k] ?? 0) + v;
    }
  }
  return {
    totalTaggedEntries,
    hasRegisterAxis: summaries.some((s) => s.hasRegisterAxis),
    hasEraAxis: summaries.some((s) => s.hasEraAxis),
    counts,
    availableExcludeTags: EXCLUDABLE_CANONICAL_TAGS.filter((tag) => (counts[tag] ?? 0) > 0),
    customTags: Object.keys(counts)
      .filter((tag) => !CANONICAL_TAG_SET.has(tag) && counts[tag] > 0)
      .sort((a, b) => (counts[b] ?? 0) - (counts[a] ?? 0)),
  };
}

export function findReadingMetaForIpa(
  entry: ReadingFilterableEntry | undefined,
  rawIpa: string,
): UserLexiconReadingMeta | undefined {
  if (!entry?.readingMeta?.length) return undefined;
  const clean = rawIpa.trim().replace(/^\[|\]$/gu, '').trim();
  if (!clean) return undefined;
  return entry.readingMeta.find((m) => m.ipa === clean);
}

export function formatReadingMetaBadge(
  meta: UserLexiconReadingMeta | undefined,
  labelForTag: (tag: string) => string,
  includeGloss = true,
): string {
  if (!meta) return '';
  const parts: string[] = [];
  if (meta.tags?.length) {
    for (const tag of meta.tags) {
      const label = labelForTag(tag);
      if (label && !parts.includes(label)) parts.push(label);
    }
  }
  if (includeGloss && meta.note) {
    const cleanNote = meta.note.trim();
    if (cleanNote && !parts.includes(cleanNote)) {
      parts.push(cleanNote.length > 18 ? `${cleanNote.slice(0, 17)}…` : cleanNote);
    }
  }
  return parts.join(' · ');
}
