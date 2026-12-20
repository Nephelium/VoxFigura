import type { ReadingRow } from '@vocalcut/g2p';

export interface ErhuaReviewItem {
  pairKey: string;
  baseChar: string;
  suffixChar: string;
  mergedWord: string;
  mergedIpa: string;
  splitBaseIpa: string;
  splitSuffixIpa: string;
  isMerged: boolean;
  defaultMerged: boolean;
  matchedWord?: string;
}

/**
 * Extract toggleable Mandarin erhua candidate pairs from reviewed rows while preserving utterance order.
 */
export function extractErhuaReviewItems(rows: readonly ReadingRow[]): ErhuaReviewItem[] {
  const items: ErhuaReviewItem[] = [];
  const seen = new Set<string>();
  for (let i = 0; i < rows.length; i++) {
    const row = rows[i];
    if (!row.erhuaPairKey || seen.has(row.erhuaPairKey)) continue;
    const baseChar = row.erhuaBaseChar ?? '';
    const suffixChar = row.erhuaSuffixChar ?? '';
    if (!baseChar || !suffixChar) continue;
    if (row.erhua) {
      seen.add(row.erhuaPairKey);
      items.push({
        pairKey: row.erhuaPairKey,
        baseChar,
        suffixChar,
        mergedWord: row.word,
        mergedIpa: row.ipa,
        splitBaseIpa: '',
        splitSuffixIpa: '',
        isMerged: true,
        defaultMerged: Boolean(row.erhuaDefaultMerged),
        ...(row.erhuaMatchedWord ? { matchedWord: row.erhuaMatchedWord } : {}),
      });
    } else if (row.erhuaSplitPart === 'base') {
      seen.add(row.erhuaPairKey);
      const next = rows[i + 1];
      const suffixRow = next && next.erhuaPairKey === row.erhuaPairKey && next.erhuaSplitPart === 'suffix'
        ? next
        : undefined;
      items.push({
        pairKey: row.erhuaPairKey,
        baseChar,
        suffixChar,
        mergedWord: baseChar + suffixChar,
        mergedIpa: row.erhuaMergedIpa ?? '',
        splitBaseIpa: row.ipa,
        splitSuffixIpa: suffixRow?.ipa ?? '',
        isMerged: false,
        defaultMerged: Boolean(row.erhuaDefaultMerged),
        ...(row.erhuaMatchedWord ? { matchedWord: row.erhuaMatchedWord } : {}),
      });
    }
  }
  return items;
}

/**
 * Flip a single erhua pair between merged (UntPhesoca erhua) and split (two characters).
 * Returns a minimal override map omitting keys that match the automatic default.
 */
export function toggleErhuaPairOverride(
  current: Readonly<Record<string, boolean>>,
  item: ErhuaReviewItem,
): Record<string, boolean> {
  const next = { ...current };
  const targetMerged = !item.isMerged;
  if (targetMerged === item.defaultMerged) {
    delete next[item.pairKey];
  } else {
    next[item.pairKey] = targetMerged;
  }
  return next;
}

/**
 * Set all currently visible erhua candidate pairs to merged or split.
 */
export function setAllErhuaPairOverrides(
  items: readonly ErhuaReviewItem[],
  mergeAll: boolean,
): Record<string, boolean> {
  const next: Record<string, boolean> = {};
  for (const item of items) {
    if (mergeAll !== item.defaultMerged) {
      next[item.pairKey] = mergeAll;
    }
  }
  return next;
}

/**
 * Drop stale override keys whose candidate pairs no longer exist in the current text.
 */
export function pruneErhuaOverrides(
  current: Readonly<Record<string, boolean>>,
  items: readonly ErhuaReviewItem[],
): Record<string, boolean> {
  if (!Object.keys(current).length) return {};
  const validKeys = new Set(items.map((item) => item.pairKey));
  const next: Record<string, boolean> = {};
  for (const [key, val] of Object.entries(current)) {
    if (validKeys.has(key)) next[key] = val;
  }
  return next;
}
