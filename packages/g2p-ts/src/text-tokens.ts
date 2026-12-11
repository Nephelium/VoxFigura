import {tr} from './shims.ts';
import {parseMandarinParenAnnotation} from './state.ts';

export const pauseMark=/^[,，、：:;；.·!?。！？…|‖\r\n]+$/u;
export const longPause=/[.·!?。！？…‖\n]/u;
/** Period following a common English abbreviation with more speech ahead. */
export const englishAbbreviationEnd = /(?:^|[\s(（"“'‘])(?:mr|mrs|ms|dr|prof|sr|jr|st|vs|etc|fig|no|vol|eq|inc|ltd|co|dept|capt|sgt|lt|pt|ft|qt|oct|sept)$/iu;
export const IPA_SPACE_PAUSE_MS = 0;
export const IPA_SLASH_PAUSE_MS = 80;
export const IPA_LONG_PAUSE_MS = 350;
/** Internal token emitted between space-separated IPA syllables when `preserveSpacePause` is enabled. */
export const IPA_SPACE_PAUSE_TOKEN = '\u2420';
export const startsIpa=(word:string)=>word.startsWith('[')||word.startsWith('［');

export type ProsodyLangHint = 'zh' | 'en' | 'ja' | 'ko' | 'ar' | 'fa' | 'ipa';
export type BracketLanguageTag = ProsodyLangHint | 'yue' | 'es' | 'auto';

const BRACKET_LANG_ALIASES: Record<string, BracketLanguageTag> = {
  '中文': 'zh', '普通话': 'zh', '汉语': 'zh', '国语': 'zh', '华语': 'zh', '官话': 'zh',
  'zh': 'zh', 'zh-cn': 'zh', 'cmn': 'zh', 'mandarin': 'zh', 'chinese': 'zh',
  '英语': 'en', '英文': 'en', '美语': 'en', '英式英语': 'en', '美式英语': 'en',
  'en': 'en', 'en-us': 'en', 'en-gb': 'en', 'english': 'en',
  '日语': 'ja', '日文': 'ja', '日本语': 'ja',
  'ja': 'ja', 'jp': 'ja', 'japanese': 'ja',
  '韩语': 'ko', '韩文': 'ko', '朝鲜语': 'ko',
  'ko': 'ko', 'kr': 'ko', 'korean': 'ko',
  '阿拉伯语': 'ar', '阿语': 'ar', '阿文': 'ar',
  'ar': 'ar', 'arabic': 'ar',
  '波斯语': 'fa', '波斯文': 'fa',
  'fa': 'fa', 'persian': 'fa', 'farsi': 'fa',
  '粤语': 'yue', '广东话': 'yue', '广府话': 'yue', '白话': 'yue',
  'yue': 'yue', 'cantonese': 'yue',
  '西班牙语': 'es', '西语': 'es', '西文': 'es',
  'es': 'es', 'spanish': 'es',
  'ipa': 'ipa', '音标': 'ipa', '国际音标': 'ipa', '宽式': 'ipa', '严式': 'ipa', '窄式': 'ipa',
  '自动': 'auto', '默认': 'auto', 'auto': 'auto', 'default': 'auto',
};

/**
 * Parse a Chinese lenticular-bracket language/prosody directive such as `【中文】`, `【英语】`,
 * `【日语】`, `【韩语】`, `【阿拉伯语】`, `【波斯语】`, `【粤语】`, `【西语】`, `【IPA】`, `【自动】`.
 * Returns `null` when the token is not a recognized language directive.
 */
export function parseLanguageBracketTag(token: string): BracketLanguageTag | null {
  const m = /^【([^【】]{1,24})】$/u.exec((token || '').trim());
  if (!m) return null;
  const key = m[1].trim().toLowerCase().replace(/\s+/gu, '');
  return BRACKET_LANG_ALIASES[key] ?? null;
}

/** Leading prosodic/stress marks that belong to the following IPA syllable (never standalone `[ə]`). */
const LEADING_IPA_SUPRA_RE = /^[ˈˌꜛꜜ↑↓↗↘]+$/u;
/** Strip all suprasegmental/boundary/punctuation marks to check if any real phonetic segment remains. */
const NON_SEGMENT_MARKS_RE = /[\s\p{P}\p{S}ˈˌːˑ‿ꜛꜜ↑↓↗↘˥˦˧˨˩꜒꜓꜔꜕꜖⁰¹²³⁴⁵⁶⁷⁸⁹\u25cc]+/gu;

function hasPhoneticSegmentBase(syl: string): boolean {
  return syl.replace(NON_SEGMENT_MARKS_RE, '').length > 0;
}

/**
 * Split a contiguous IPA syllable run right after a trailing tone contour cluster
 * (Chao bars `˥˦˧˨˩`, left-stem sandhi bars `꜒-꜖`, superscript tone digits `⁰-⁹`,
 * and optional parenthesized sandhi contour) whenever another phonetic segment immediately follows.
 * Example: `kʰɛ˥ɕin˥tɕjəʊ˦˩xaʊ˨˩` -> `['kʰɛ˥', 'ɕin˥', 'tɕjəʊ˦˩', 'xaʊ˨˩']`.
 */
const TONE_CONTOUR_SPLIT_RE =
  /(?<=[^\s˥˦˧˨˩꜒꜓꜔꜕꜖⁰¹²³⁴⁵⁶⁷⁸⁹()‿])((?:[˥˦˧˨˩꜒꜓꜔꜕꜖⁰¹²³⁴⁵⁶⁷⁸⁹]+(?:\([˥˦˧˨˩꜒꜓꜔꜕꜖⁰¹²³⁴⁵⁶⁷⁸⁹]+\))?)|(?:\([˥˦˧˨˩꜒꜓꜔꜕꜖⁰¹²³⁴⁵⁶⁷⁸⁹]+\)))(?=[^\s˥˦˧˨˩꜒꜓꜔꜕꜖⁰¹²³⁴⁵⁶⁷⁸⁹()‿])/gu;

function splitByToneContours(syl: string): string[] {
  if (!/[˥˦˧˨˩꜒꜓꜔꜕꜖⁰¹²³⁴⁵⁶⁷⁸⁹]/u.test(syl)) return [syl];
  return syl
    .replace(TONE_CONTOUR_SPLIT_RE, '$1\0')
    .split('\0')
    .filter(Boolean);
}

/**
 * Characters that unambiguously mark bare phonetic/IPA notation (never ordinary English orthography):
 *  - IPA extensions, spacing modifiers, superscript tone digits, Chao tone bars, left-stem sandhi bars,
 *    combining diacritics on phonetic bases, tie bars, stress/length/step marks.
 */
const BARE_IPA_MARKER_RE =
  /[ɐ-ʯᴀ-ᶿ⁰¹²³⁴⁵⁶⁷⁸⁹˥˦˧˨˩꜒꜓꜔꜕꜖ˈˌːˑʰʱʷʲˠˤ˞̚ʼⁿˡ˔˕˖˗˓˒˘͜͡‿ꜛꜜθðβɸχʁħʕʡʢʘǀǃǂǁɓɗʄɠʛɱɳɲɴɬɮʋɹɻɰɭʎʟɾɽʀʙɚɝɪʏʊɛœøɯɤʌɑɒɔəɨʉɶɘɵɜɞɿʅ]|[\u0300-\u036F\u1DC0-\u1DFF]/u;

const PAREN_TONE_BAR_RE = /\([˥˦˧˨˩꜒꜓꜔꜕꜖⁰¹²³⁴⁵⁶⁷⁸⁹]+\)/u;

export function looksLikeBareIpaToken(token: string): boolean {
  if (!token || pauseMark.test(token)) return false;
  if (/^\d+$/u.test(token)) return false;
  if (!hasPhoneticSegmentBase(token)) return false;
  return BARE_IPA_MARKER_RE.test(token) || PAREN_TONE_BAR_RE.test(token);
}

/** Return the last recognized `【...】` language directive inside a text chunk, if any. */
export function extractLastLanguageBracketTag(text: string): BracketLanguageTag | null {
  let last: BracketLanguageTag | null = null;
  for (const m of text.matchAll(/【[^【】]{1,24}】/gu)) {
    const tag = parseLanguageBracketTag(m[0]);
    if (tag !== null) last = tag;
  }
  return last;
}

/**
 * Split the interior of `[...]` (or a bare IPA run) into per-syllable `[...]` tokens and pause marks:
 *  - Whitespace separates syllables (`[jɜu¹¹ jɜt⁴⁵]` -> `['[jɜu¹¹]', '[jɜt⁴⁵]']`). When
 *    `preserveSpacePause` is true (used by `reviewText`), inter-syllable whitespace emits
 *    `IPA_SPACE_PAUSE_TOKEN` (`0 ms` continuous coarticulation without `phraseEnd`, matching Mandarin/English).
 *  - Explicit `/` emits `IPA_SLASH_PAUSE_MS` (`80 ms`); `,` / `|` emits `180 ms`; `.` / `·` / `‖` emits `350 ms`.
 *  - Word-internal tight `.` (e.g. `ˈfəʊ.nɪ.tɪks`) splits adjacent syllables with zero pause.
 *  - Linking arc `‿` attaches to the preceding syllable so zero-gap linking is preserved.
 */
export function splitIpaSpanTokens(
  rawInner: string,
  options?: { preserveSpacePause?: boolean },
): string[] {
  const preserveSpacePause = Boolean(options?.preserveSpacePause);
  const out: string[] = [];
  // Strip dotted-circle placeholder `◌` (U+25CC) copied from IPA charts when attached after a base
  const trimmed = rawInner
    .trim()
    .replace(/(?<=[^\s,，、：:;；·!?。！？….\u25cc])\u25cc(?=[\p{M}ʰʱʷʲˠˤ˞ʼⁿˡːˑ˘˔˕˖˗˓˒])/gu, '');
  if (!trimmed) return out;

  // Match parenthesized sandhi contours like `(˦˥˦꜓꜓)` attached to a syllable, pause punctuation
  // (including IPA prosodic breaks `|` and `‖`), whitespace runs, or non-space phonetic runs
  const pieces =
    trimmed.match(
      /(?:[^\s,，、：:;；·!?。！？…|‖]+(?:\([˥˦˧˨˩꜒꜓꜔꜕꜖⁰¹²³⁴⁵⁶⁷⁸⁹]+\))?)|[,，、：:;；·!?。！？…|‖]+|\s+/gu,
    ) ?? [];

  let pendingSpace = false;
  let pendingPrefix = '';

  for (let piece of pieces) {
    if (/^\s+$/u.test(piece)) {
      if (preserveSpacePause) pendingSpace = true;
      continue;
    }
    if (pauseMark.test(piece)) {
      pendingSpace = false;
      pendingPrefix = '';
      out.push(piece);
      continue;
    }
    if (LEADING_IPA_SUPRA_RE.test(piece)) {
      pendingPrefix += piece;
      continue;
    }
    const orphanDiacritic = /^(?:\u25cc)?([\p{M}ʰʱʷʲˠˤ˞ʼⁿˡːˑ˘˔˕˖˗˓˒]+)$/u.exec(piece);
    if (orphanDiacritic) {
      pendingSpace = false;
      const prev = out.at(-1);
      if (prev && prev.startsWith('[') && prev.endsWith(']')) {
        out[out.length - 1] = `[${prev.slice(1, -1)}${orphanDiacritic[1]}]`;
      }
      continue;
    }
    if (piece === '\u25cc' || !hasPhoneticSegmentBase(piece)) {
      pendingSpace = false;
      continue;
    }
    // Trailing sentence period(s), e.g. `lei³¹.` or standalone `.`
    let trailingSentenceDot = '';
    const trailMatch = /^(.*?)(\.+)$/u.exec(piece);
    if (trailMatch && trailMatch[1]) {
      piece = trailMatch[1];
      trailingSentenceDot = trailMatch[2];
    } else if (/^\.+$/u.test(piece)) {
      pendingSpace = false;
      pendingPrefix = '';
      out.push('.');
      continue;
    }

    if (pendingSpace) {
      const prev = out.at(-1);
      if (prev && startsIpa(prev) && !prev.endsWith('‿]') && !prev.endsWith('‿］')) {
        out.push(IPA_SPACE_PAUSE_TOKEN);
      }
      pendingSpace = false;
    }

    // Split on linking arc `‿` while keeping `‿` on the left syllable to signal zero-gap liaison
    const liaisonParts = piece.split(/(?<=‿)|(?=‿)/gu);
    const mergedLiaison: string[] = [];
    for (const lp of liaisonParts) {
      if (lp === '‿') {
        if (mergedLiaison.length > 0) mergedLiaison[mergedLiaison.length - 1] += '‿';
      } else if (lp) {
        mergedLiaison.push(lp);
      }
    }

    for (const wordChunk of mergedLiaison) {
      // Split on explicit syllable dot `.` inside IPA word (e.g. `nɔ˞.məl`, zero pause),
      // then split adjacent tone-marked syllables (e.g. `kʰɛ˥ɕin˥tɕjəʊ˦˩xaʊ˨˩`, zero pause).
      const dotSyllables = wordChunk.split('.').map((s) => s.trim()).filter(Boolean);
      for (const dotSyl of dotSyllables) {
        if (LEADING_IPA_SUPRA_RE.test(dotSyl)) {
          pendingPrefix += dotSyl;
          continue;
        }
        if (!hasPhoneticSegmentBase(dotSyl)) {
          continue;
        }
        for (const rawSyl of splitByToneContours(dotSyl)) {
          if (LEADING_IPA_SUPRA_RE.test(rawSyl)) {
            pendingPrefix += rawSyl;
            continue;
          }
          if (!hasPhoneticSegmentBase(rawSyl) && !/^\d+$/u.test(rawSyl)) {
            continue;
          }
          const syl = pendingPrefix ? `${pendingPrefix}${rawSyl}` : rawSyl;
          pendingPrefix = '';
          // Plain ASCII digits standing alone remain plain digit tokens (read as numbers, not IPA)
          if (/^\d+$/u.test(syl)) {
            out.push(syl);
          } else {
            out.push(`[${syl}]`);
          }
        }
      }
    }

    if (trailingSentenceDot) {
      out.push(trailingSentenceDot);
    }
  }
  return out;
}

/**
 * Tokenize unbracketed text:
 *  - Han characters individually
 *  - Bare IPA syllables (including Chao tone bars, superscript tones, and parenthesized sandhi) as `[...]`
 *  - Pure ASCII numbers `\d+` as separate number tokens (never merged as tone suffixes!)
 *  - Plain Latin words (with apostrophes)
 *  - Punctuation / line breaks
 */
export function tokens(
  text: string,
  options?: { preserveSpacePause?: boolean },
): string[] {
  const preserveSpacePause = Boolean(options?.preserveSpacePause);
  const rawRe =
    /【[^【】]{1,24}】|\p{Script=Han}(?:\([^()]{1,10}\)|（[^（）]{1,10}）)?|\d+|[^\s\p{Script=Han},，、：:;；!?。！？…|‖\[\]［］【】()（）/／\\"“”‘’《》「」『』〈〉]+(?:\([˥˦˧˨˩꜒꜓꜔꜕꜖⁰¹²³⁴⁵⁶⁷⁸⁹]+\))?|\r?\n|[^\s]/gu;
  const rawMatches: Array<{ run: string; hadSpaceBefore: boolean }> = [];
  let prevEnd = 0;
  for (const m of text.matchAll(rawRe)) {
    const start = m.index ?? 0;
    const run = m[0];
    const hadSpaceBefore = start > prevEnd && /\s/u.test(text.slice(prevEnd, start));
    rawMatches.push({ run, hadSpaceBefore });
    prevEnd = start + run.length;
  }

  // Expand Han+paren runs that are NOT valid Mandarin pinyin/tone annotations back into normal tokens
  const normalizedRuns: Array<{ run: string; hadSpaceBefore: boolean }> = [];
  for (const { run, hadSpaceBefore } of rawMatches) {
    const hanParen = /^(\p{Script=Han})(?:\(([^()]{1,10})\)|（([^（）]{1,10})）)$/u.exec(run);
    if (hanParen) {
      const parsed = parseMandarinParenAnnotation(hanParen[2] ?? hanParen[3] ?? '');
      if (parsed) {
        normalizedRuns.push({ run: `${hanParen[1]}(${parsed.canonical})`, hadSpaceBefore });
      } else {
        normalizedRuns.push({ run: hanParen[1], hadSpaceBefore });
        const rest = run.slice(hanParen[1].length);
        const sub = rest.match(/\p{Script=Han}|\d+|[\uac00-\ud7a3]+|[\p{Script=Latin}\p{M}]+(?:['’][\p{Script=Latin}\p{M}]+)*|[^\s]/gu) ?? [];
        for (const s of sub) normalizedRuns.push({ run: s, hadSpaceBefore: false });
      }
    } else {
      normalizedRuns.push({ run, hadSpaceBefore });
    }
  }

  // Heuristic: if >=50% of multi-char runs in this chunk contain unambiguous IPA markers,
  // treat adjacent short ASCII phonetic syllables (like `la`, `ma`, `si`, `mi`) in the same IPA sentence as IPA too.
  const wordLike = normalizedRuns
    .map((entry) => entry.run)
    .filter(
      (r) => r.length > 1 && !pauseMark.test(r) && !/^\d+$/u.test(r) && !/^\p{Script=Han}\([^()]+\)$/u.test(r),
    );
  const ipaRatio =
    wordLike.length > 0
      ? wordLike.filter((r) => looksLikeBareIpaToken(r)).length / wordLike.length
      : 0;
  const inBareIpaPassage = ipaRatio >= 0.5 && wordLike.length >= 2;

  const out: string[] = [];
  for (const { run, hadSpaceBefore } of normalizedRuns) {
    if (/^【[^【】]{1,24}】$/u.test(run)) {
      if (parseLanguageBracketTag(run) !== null) {
        out.push(run);
      } else {
        // Non-directive lenticular brackets `【...】`: strip brackets and tokenize interior cleanly (no `[ə]`)
        const inner = run.slice(1, -1).trim();
        if (inner) out.push(...tokens(inner, options));
      }
      continue;
    }
    if (
      /^\p{Script=Han}$/u.test(run) ||
      /^\p{Script=Han}\([^()]+\)$/u.test(run) ||
      /^[\uac00-\ud7a3]+$/u.test(run) ||
      /^\d+$/u.test(run) ||
      pauseMark.test(run)
    ) {
      out.push(run);
      continue;
    }
    if (looksLikeBareIpaToken(run) || (inBareIpaPassage && /^[\p{Script=Latin}\p{M}']+$/u.test(run))) {
      const prev = out.at(-1);
      if (
        preserveSpacePause &&
        hadSpaceBefore &&
        prev &&
        startsIpa(prev) &&
        !prev.endsWith('‿]') &&
        !prev.endsWith('‿］')
      ) {
        out.push(IPA_SPACE_PAUSE_TOKEN);
      }
      out.push(...splitIpaSpanTokens(run, options));
      continue;
    }
    // Split plain text run into standard words, Hangul runs, numbers, and punctuation
    const sub =
      run.match(
        /\d+|[\uac00-\ud7a3]+|[\p{Script=Latin}\p{M}]+(?:['’][\p{Script=Latin}\p{M}]+)*|[^\s]/gu,
      ) ?? [];
    out.push(...sub);
  }
  return out;
}

export function speechTokens(
  source: string,
  options?: { preserveSpacePause?: boolean },
): string[] {
  const result: string[] = [];
  const chunks = source.match(/\[[^\[\]［］]*\]|［[^\[\]［］]*］|[^\[\]［］]+|[\[\]［］]/gu) ?? [];
  for (const chunk of chunks) {
    if (startsIpa(chunk) && chunk.length > 1) {
      const inner = chunk.slice(1, -1).trim();
      if (inner) result.push(...splitIpaSpanTokens(inner, options));
    } else if (/[\[\]［］]/u.test(chunk)) {
      throw Error(tr('modules.vocal-tract.text_brackets'));
    } else {
      result.push(...tokens(chunk, options));
    }
  }
  return result;
}

// Keep neighbouring kana together for mora segmentation and dictionary lookup.
const kanaRun = /([ぁ-ゖァ-ヶーゟヿ・\u3099\u309a\uff65-\uff9f]+)/gu;
export const isKanaRun = (value: string) => /^[ぁ-ゖァ-ヶーゟヿ・\u3099\u309a\uff65-\uff9f]+$/u.test(value);

export function mixedSpeechTokens(
  source: string,
  options?: { preserveSpacePause?: boolean },
): string[] {
  const chunks = source.split(/(\[[^\[\]［］]*\]|［[^\[\]［］]*］)/gu);
  return chunks.flatMap((chunk) =>
    startsIpa(chunk) && chunk.length > 1
      ? speechTokens(chunk, options)
      : chunk.split(kanaRun).flatMap((part) => (isKanaRun(part) ? [part] : speechTokens(part, options))),
  );
}
