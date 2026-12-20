import rawNonErhua from './mandarin-non-erhua.json' with { type: 'json' };
import { foldZhTradToSimp } from './zh-fold.ts';

export type ErhuaDefaultDecision = {
  /** Whether the `base + 儿/兒` pair should merge by default under UntPhesoca erhua rules. */
  shouldMerge: boolean;
  /** Matched lexicon word when kept split (or forced merged) by the built-in non-erhua / erhua lists. */
  matchedWord?: string;
  /** Reason classification for UI hints and testing. */
  reason: 'default_erhua' | 'must_erhua' | 'non_erhua_ending' | 'non_erhua_context' | 'er_prefix';
};

export interface MandarinNonErhuaLexiconMeta {
  version: string;
  sources: readonly string[];
  mustErhuaCount: number;
  erPrefixCount: number;
  nonErhuaEndingCount: number;
  nonErhuaContextCount: number;
}

const MUST_ERHUA_SET = new Set<string>(rawNonErhua.mustErhuaWords);
const ER_PREFIX_SET = new Set<string>(rawNonErhua.erPrefixWords);
const NON_ERHUA_ENDING_SET = new Set<string>(rawNonErhua.nonErhuaEndingWords);
const NON_ERHUA_CONTEXT_LIST: readonly { word: string; erIndices: readonly number[] }[] =
  rawNonErhua.nonErhuaContextWords.map((word) => {
    const chars = Array.from(word);
    const erIndices: number[] = [];
    chars.forEach((ch, idx) => {
      if (ch === '儿' && idx > 0 && idx < chars.length - 1) erIndices.push(idx);
    });
    return { word, erIndices };
  });

const MAX_MUST_LEN = Math.max(2, ...rawNonErhua.mustErhuaWords.map((w) => Array.from(w).length));
const MAX_PREFIX_LEN = Math.max(2, ...rawNonErhua.erPrefixWords.map((w) => Array.from(w).length));
const MAX_ENDING_LEN = Math.max(2, ...rawNonErhua.nonErhuaEndingWords.map((w) => Array.from(w).length));

export const mandarinNonErhuaMeta: MandarinNonErhuaLexiconMeta = Object.freeze({
  version: rawNonErhua.version,
  sources: Object.freeze([...rawNonErhua.sources]),
  mustErhuaCount: MUST_ERHUA_SET.size,
  erPrefixCount: ER_PREFIX_SET.size,
  nonErhuaEndingCount: NON_ERHUA_ENDING_SET.size,
  nonErhuaContextCount: NON_ERHUA_CONTEXT_LIST.length,
});

export function isErhuaSuffixChar(ch: string): boolean {
  return ch === '儿' || ch === '兒';
}

/**
 * Determine whether a Mandarin `chars[baseIndex] + 儿/兒` pair inside a contiguous Hanzi run
 * should merge into an UntPhesoca erhua syllable by default, or stay split into two characters
 * according to the built-in non-erhua word list.
 *
 * Priority (highest to lowest):
 * 1. Explicit mid-word non-erhua context (`花儿乐队`, `托儿所`, `台儿庄`, `吊儿郎当`, ...)
 * 2. Non-erhua `...儿` ending word (`女儿`, `婴儿`, `幼儿`, `孤儿`, `健儿`, `胎儿`, ...)
 * 3. High-priority `mustErhuaWords` (`这儿`, `哪儿`, `一点儿`, `一会儿`, ... beats `erPrefixWords` boundary collisions like `这儿化了`)
 * 4. `儿`-initial compound words (`儿子`, `儿童`, `儿女`, `儿歌`, `儿化`, ...) where `儿` starts the following word
 * 5. Default: merge by UntPhesoca erhua rules
 */
export function decideMandarinErhuaDefault(
  hanRunChars: readonly string[],
  baseIndex: number,
): ErhuaDefaultDecision {
  const erIndex = baseIndex + 1;
  if (baseIndex < 0 || erIndex >= hanRunChars.length) {
    return { shouldMerge: false, reason: 'non_erhua_context' };
  }
  const folded = hanRunChars.map((ch) => foldZhTradToSimp(ch));
  if (folded[erIndex] !== '儿') {
    return { shouldMerge: false, reason: 'non_erhua_context' };
  }

  // 1. Mid-word non-erhua contexts (e.g. 花儿乐队, 托儿所, 台儿庄, 鹿儿岛, 吊儿郎当)
  for (const ctx of NON_ERHUA_CONTEXT_LIST) {
    const ctxChars = Array.from(ctx.word);
    for (const offset of ctx.erIndices) {
      const start = erIndex - offset;
      const end = start + ctxChars.length;
      if (start < 0 || end > folded.length) continue;
      let match = true;
      for (let k = 0; k < ctxChars.length; k++) {
        if (folded[start + k] !== ctxChars[k]) {
          match = false;
          break;
        }
      }
      if (match) {
        return { shouldMerge: false, matchedWord: ctx.word, reason: 'non_erhua_context' };
      }
    }
  }

  // 2. Non-erhua `...儿` ending words (longest suffix ending at erIndex)
  for (let len = Math.min(MAX_ENDING_LEN, erIndex + 1); len >= 2; len--) {
    const slice = folded.slice(erIndex - len + 1, erIndex + 1).join('');
    if (NON_ERHUA_ENDING_SET.has(slice)) {
      return { shouldMerge: false, matchedWord: slice, reason: 'non_erhua_ending' };
    }
  }

  // 3. High-priority must-erhua words (e.g. 这儿 in 这儿化了)
  for (let len = Math.min(MAX_MUST_LEN, erIndex + 1); len >= 2; len--) {
    const slice = folded.slice(erIndex - len + 1, erIndex + 1).join('');
    if (MUST_ERHUA_SET.has(slice)) {
      return { shouldMerge: true, matchedWord: slice, reason: 'must_erhua' };
    }
  }

  // 4. `儿`-initial compound words starting at erIndex (e.g. 儿子, 儿童, 儿化, 儿歌)
  for (let len = Math.min(MAX_PREFIX_LEN, folded.length - erIndex); len >= 2; len--) {
    const slice = folded.slice(erIndex, erIndex + len).join('');
    if (ER_PREFIX_SET.has(slice)) {
      return { shouldMerge: false, matchedWord: slice, reason: 'er_prefix' };
    }
  }

  // 5. Default: merge by UntPhesoca erhua rule
  return { shouldMerge: true, reason: 'default_erhua' };
}

/**
 * Allocate a deterministic occurrence key for a candidate erhua pair (e.g. `花#0`, `花#1`)
 * so split/merge user overrides remain invariant across sentence/directive/VoQS splitting.
 */
export function nextErhuaPairKey(
  baseChar: string,
  counters?: Map<string, number>,
): string {
  const normBase = foldZhTradToSimp(baseChar) || baseChar;
  const count = counters?.get(normBase) ?? 0;
  counters?.set(normBase, count + 1);
  return `${normBase}#${count}`;
}
