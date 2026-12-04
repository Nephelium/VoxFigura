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

const DEFAULT_REGULAR_SPREAD = 5.4;
const DEFAULT_PREFERRED_SPREAD = 3.2;

function matchesEntry(
  entry: ZhihuAuthorIdentity,
  author: ZhihuAuthorIdentity,
  ambiguousAvatars: Set<string>,
): boolean {
  if (hasZhihuAuthorIdentity(entry)) return matchZhihuAuthor(entry, author, ambiguousAvatars);
  const key = authorNameKey(entry.name);
  return Boolean(key && key === authorNameKey(author.name));
}

function partitionZhihuHits(
  hits: readonly ZhihuHit[],
  preferences: ZhihuPreferences,
): { preferred: ZhihuHit[]; regular: ZhihuHit[] } {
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
  return { preferred, regular };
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
  hits: readonly (Pick<ZhihuHit, 'id'> & Partial<ZhihuHit>)[],
  options?: {
    previousIds?: readonly string[];
    preferences?: ZhihuPreferences;
    rng?: () => number;
  },
): Map<string, number> {
  const rng = options?.rng ?? Math.random;
  const build = () => {
    const map = new Map<string, number>();
    for (const hit of hits) {
      map.set(hit.id, rng() - 0.5);
    }
    return map;
  };

  const rankIds = (map: Map<string, number>): string[] => {
    if (options?.preferences) {
      return rankAndDiversifyZhihuHits(hits as ZhihuHit[], options.preferences, map).map((h) => h.id);
    }
    return jitterSort(hits, map, DEFAULT_REGULAR_SPREAD).map((h) => h.id);
  };

  let map = build();
  const prev = options?.previousIds;
  const sameAsPrev = (ids: string[]) =>
    Boolean(prev && ids.length === prev.length && ids.every((id, idx) => id === prev[idx]));

  if (hits.length >= 2 && prev?.length) {
    let ordered = rankIds(map);
    for (let attempt = 0; attempt < 4 && sameAsPrev(ordered); attempt++) {
      map = build();
      ordered = rankIds(map);
    }
    if (sameAsPrev(ordered)) {
      // Guarantee at least one visible neighbor swap inside a surviving bucket
      const buckets: Array<{ items: readonly Pick<ZhihuHit, 'id'>[] }> = options?.preferences
        ? (() => {
            const { preferred, regular } = partitionZhihuHits(hits as ZhihuHit[], options.preferences);
            return [{ items: regular }, { items: preferred }];
          })()
        : [{ items: hits }];
      const target = buckets.find((b) => b.items.length >= 2)?.items;
      if (target && target.length >= 2) {
        const swapIdx = Math.floor(rng() * Math.min(3, target.length - 1));
        map.set(target[swapIdx].id, 0.5);
        map.set(target[swapIdx + 1].id, -0.5);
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
  const { preferred, regular } = partitionZhihuHits(hits, preferences);
  if (!jitterMap || jitterMap.size === 0) {
    return [...preferred, ...regular];
  }

  return [
    ...jitterSort(preferred, jitterMap, DEFAULT_PREFERRED_SPREAD),
    ...jitterSort(regular, jitterMap, DEFAULT_REGULAR_SPREAD),
  ];
}
