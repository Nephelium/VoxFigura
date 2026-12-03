import type { ZhihuHit } from './zhihu-content';
import {
  ambiguousAuthorAvatars,
  authorNameKey,
  hasZhihuAuthorIdentity,
  matchZhihuAuthor,
  type ZhihuAuthorIdentity,
} from './zhihu-author-identity.mjs';
import { hitAuthor, type ZhihuPreferences } from './zhihu-author-preferences';
import { hasBlockedKeyword } from './zhihu-keyword-preferences.mjs';

export type SearchJitterMap = ReadonlyMap<string, number>;

const DEFAULT_REGULAR_SPREAD = 4.6;
const DEFAULT_PREFERRED_SPREAD = 1.8;

function matchesEntry(
  entry: ZhihuAuthorIdentity,
  author: ZhihuAuthorIdentity,
  ambiguousAvatars: Set<string>,
): boolean {
  if (hasZhihuAuthorIdentity(entry)) return matchZhihuAuthor(entry, author, ambiguousAvatars);
  const key = authorNameKey(entry.name);
  return Boolean(key && key === authorNameKey(author.name));
}

function jitterSort<T extends { id: string }>(
  items: readonly T[],
  jitterMap: SearchJitterMap,
  spread: number,
): T[] {
  if (items.length <= 1 || jitterMap.size === 0) return [...items];
  return items
    .map((item, index) => {
      const unit = jitterMap.get(item.id) ?? 0;
      return { item, index, score: index + unit * spread };
    })
    .sort((a, b) => a.score - b.score || a.index - b.index)
    .map((entry) => entry.item);
}

/**
 * Generates a fresh per-hit jitter map in [-0.5, 0.5] so each search yields
 * organic variety while keeping relevance/votes dominant and UI renders stable.
 */
export function createSearchJitterMap(
  hits: readonly Pick<ZhihuHit, 'id'>[],
  options?: {
    previousIds?: readonly string[];
    rng?: () => number;
  },
): Map<string, number> {
  const rng = options?.rng ?? Math.random;
  const build = () => {
    const map = new Map<string, number>();
    for (const hit of hits) {
      // Mild triangular-ish spread centered near 0 keeps top hits near the top
      // while allowing neighboring hits to trade positions naturally.
      const unit = (rng() + rng() - 1) * 0.5;
      map.set(hit.id, unit);
    }
    return map;
  };

  let map = build();
  const prev = options?.previousIds;
  if (hits.length >= 2 && prev && prev.length === hits.length) {
    const ordered = jitterSort(hits, map, DEFAULT_REGULAR_SPREAD).map((h) => h.id);
    if (ordered.every((id, idx) => id === prev[idx])) {
      map = build();
      const secondTry = jitterSort(hits, map, DEFAULT_REGULAR_SPREAD).map((h) => h.id);
      if (secondTry.every((id, idx) => id === prev[idx])) {
        // Guarantee at least one visible neighbor swap on explicit re-search / re-shuffle
        const swapIdx = Math.min(hits.length - 2, Math.floor(rng() * Math.min(3, hits.length - 1)));
        map.set(hits[swapIdx].id, 0.45);
        map.set(hits[swapIdx + 1].id, -0.45);
      }
    }
  }
  return map;
}

/**
 * Applies personal blocked/preferred author & keyword rules, then applies
 * gentle rank-weighted jitter inside preferred and regular buckets separately.
 */
export function rankAndDiversifyZhihuHits(
  hits: readonly ZhihuHit[],
  preferences: ZhihuPreferences,
  jitterMap?: SearchJitterMap | null,
): ZhihuHit[] {
  const authors = hits.map(hitAuthor);
  const ambiguous = ambiguousAuthorAvatars(authors);
  const preferred: ZhihuHit[] = [];
  const regular: ZhihuHit[] = [];

  for (let i = 0; i < hits.length; i++) {
    const hit = hits[i];
    const author = authors[i];
    if (
      hasBlockedKeyword(hit.title, preferences.keywords.blocked) ||
      hasBlockedKeyword(hit.fullSummary ?? hit.summary, preferences.keywords.blocked)
    ) {
      continue;
    }
    const matches = (entry: ZhihuAuthorIdentity) => matchesEntry(entry, author, ambiguous);
    if (preferences.blocked.some(matches)) continue;
    if (preferences.preferred.some(matches)) preferred.push(hit);
    else regular.push(hit);
  }

  preferred.sort((a, b) => (b.voteupCount ?? -1) - (a.voteupCount ?? -1));
  if (!jitterMap || jitterMap.size === 0) {
    return [...preferred, ...regular];
  }

  return [
    ...jitterSort(preferred, jitterMap, DEFAULT_PREFERRED_SPREAD),
    ...jitterSort(regular, jitterMap, DEFAULT_REGULAR_SPREAD),
  ];
}
