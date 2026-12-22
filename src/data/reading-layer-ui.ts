/**
 * Localized UI helpers for reading-layer tags, candidate badges, and active tagged book inspection.
 */
import { zhScriptFallbackChars } from '@vocalcut/g2p';
import { t } from '@/i18n';
import { mcpDictBookNeedsTagRefresh } from './mcpdict-client';
import {
  findReadingMetaForIpa,
  formatReadingMetaBadge,
  isCanonicalReadingTag,
  mergeReadingTagSummaries,
  summarizeEntriesReadingTags,
  type BookReadingTagSummary,
  type CanonicalReadingTag,
} from './reading-layer-filter';
import type { UserLexiconBook, UserLexiconEntry } from './user-lexicon';

const CANONICAL_TAG_I18N_KEY: Readonly<Record<CanonicalReadingTag, string>> = {
  wen: 'research.readingFilter.tag.wen',
  bai: 'research.readingFilter.tag.bai',
  written: 'research.readingFilter.tag.written',
  colloquial: 'research.readingFilter.tag.colloquial',
  old: 'research.readingFilter.tag.old',
  new: 'research.readingFilter.tag.new',
  alt: 'research.readingFilter.tag.alt',
  vulgar: 'research.readingFilter.tag.vulgar',
  xundu: 'research.readingFilter.tag.xundu',
  uncertain: 'research.readingFilter.tag.uncertain',
};

export function readingTagLabel(tag: string): string {
  if (isCanonicalReadingTag(tag)) {
    return t(CANONICAL_TAG_I18N_KEY[tag]);
  }
  return tag;
}

export function formatEntryCandidateBadge(
  entry: Pick<UserLexiconEntry, 'ipaJoined' | 'altIpas' | 'readingMeta'> | undefined,
  rawIpa: string,
  includeGloss = true,
): string {
  const meta = findReadingMetaForIpa(entry, rawIpa);
  return formatReadingMetaBadge(meta, readingTagLabel, includeGloss);
}

function findEntryInBookForWord(book: UserLexiconBook, word: string): UserLexiconEntry | undefined {
  const clean = word.normalize('NFC').trim();
  if (!clean) return undefined;
  const entries = book.entries;
  for (const lang of ['ipa', 'ltc', 'zh', 'yue'] as const) {
    const direct = entries[`${lang}:${clean}`];
    if (direct?.readingMeta?.length) return direct;
  }
  if (Array.from(clean).length === 1) {
    for (const altCh of zhScriptFallbackChars(clean)) {
      for (const lang of ['ipa', 'ltc', 'zh', 'yue'] as const) {
        const hit = entries[`${lang}:${altCh}`];
        if (hit?.readingMeta?.length) return hit;
      }
    }
  }
  return undefined;
}

export function lookupReadingCandidateBadgeFromBooks(
  word: string,
  rawIpa: string,
  books: readonly UserLexiconBook[],
  includeGloss = true,
): string {
  if (!books.length || !word.trim() || !rawIpa.trim()) return '';
  for (const book of books) {
    const entry = findEntryInBookForWord(book, word);
    if (!entry) continue;
    const badge = formatEntryCandidateBadge(entry, rawIpa, includeGloss);
    if (badge) return badge;
  }
  return '';
}

export interface ActiveReadingFilterContext {
  taggedBooks: UserLexiconBook[];
  legacyMcpBooks: UserLexiconBook[];
  summary: BookReadingTagSummary;
}

export function inspectBooksReadingFilterContext(
  books: readonly UserLexiconBook[],
): ActiveReadingFilterContext {
  const uniqueBooks: UserLexiconBook[] = [];
  const seen = new Set<string>();
  for (const b of books) {
    if (!b || seen.has(b.id)) continue;
    seen.add(b.id);
    uniqueBooks.push(b);
  }
  const taggedBooks: UserLexiconBook[] = [];
  const legacyMcpBooks: UserLexiconBook[] = [];
  const summaries: BookReadingTagSummary[] = [];

  for (const b of uniqueBooks) {
    const sum = summarizeEntriesReadingTags(b.entries);
    if (sum.totalTaggedEntries > 0) {
      taggedBooks.push(b);
      summaries.push(sum);
    } else if (mcpDictBookNeedsTagRefresh(b)) {
      legacyMcpBooks.push(b);
    }
  }

  return {
    taggedBooks,
    legacyMcpBooks,
    summary: mergeReadingTagSummaries(summaries),
  };
}
