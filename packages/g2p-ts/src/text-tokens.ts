import {tr} from './shims.ts';
import {parseMandarinParenAnnotation} from './state.ts';
import {foldZhTradToSimp} from './zh-fold.ts';

export const pauseMark = /^[,，、：:;；.!?。！？…|‖\r\n]+$/u;
export const longPause = /[.!?。！？…‖\n]/u;
/** Period following a common English abbreviation with more speech ahead. */
export const englishAbbreviationEnd = /(?:^|[\s(（"“'‘])(?:mr|mrs|ms|dr|prof|sr|jr|st|vs|etc|fig|no|vol|eq|inc|ltd|co|dept|capt|sgt|lt|pt|ft|qt|oct|sept)$/iu;
export const IPA_SPACE_PAUSE_MS = 0;
export const IPA_SHORT_PAUSE_MS = 80;
export const IPA_MEDIUM_PAUSE_MS = 180;
export const IPA_LONG_PAUSE_MS = 350;
export const EXTIPA_TIMED_PAUSE_MAX_MS = 5000;
/** Internal token emitted between space-separated IPA syllables when `preserveSpacePause` is enabled. */
export const IPA_SPACE_PAUSE_TOKEN = '\u2420';
export const startsIpa=(word:string)=>word.startsWith('[')||word.startsWith('［');

/**
 * extIPA pause notation (ICPLA 2025):
 *  - `(.)` short pause (`80 ms`, no `phraseEnd`)
 *  - `(..)` medium pause (`180 ms`, `phraseEnd: true`)
 *  - `(...)` / `(…)` long pause (`350 ms`, `phraseEnd: true`)
 *  - Timed pauses requiring either an explicit unit (`ms`/`msec`/`s`/`sec`) or a decimal point
 *    (e.g. `(0.5s)`, `(250ms)`, `(1.3 sec)`, `(0.8)`), avoiding collision with bare integer
 *    Mandarin/Japanese tone/accent annotations like `不(2)` or `桜(0)`.
 */
export const EXTIPA_PAUSE_SOURCE =
  '[(（]\\s*(?:\\.{1,3}|…|\\d+(?:\\.\\d+)?\\s*(?:[mM][sS](?:[eE][cC])?|[sS](?:[eE][cC])?)|\\d+\\.\\d+)\\s*[)）]';

const EXTIPA_DOT_PAUSE_RE = /^[(（]\s*(\.{1,3}|…)\s*[)）]$/u;
const EXTIPA_UNIT_PAUSE_RE = /^[(（]\s*(\d+(?:\.\d+)?)\s*(ms|msec|s|sec)\s*[)）]$/iu;
const EXTIPA_DECIMAL_PAUSE_RE = /^[(（]\s*(\d+\.\d+)\s*[)）]$/u;
const EXTIPA_ANY_RE = new RegExp(EXTIPA_PAUSE_SOURCE, 'u');
const EXTIPA_GLOBAL_RE = new RegExp(EXTIPA_PAUSE_SOURCE, 'gu');
const EXTIPA_ANCHORED_RE = new RegExp(EXTIPA_PAUSE_SOURCE, 'yu');

export interface ParsedExtIpaPause {
  kind: 'short' | 'medium' | 'long' | 'timed';
  durationMs: number;
  phraseEnd: boolean;
  timed: boolean;
}

export interface ResolvedPauseDirective {
  durationMs: number;
  phraseEnd: boolean;
  timed: boolean;
  isQuestion: boolean;
}

export function parseExtIpaPause(token: string): ParsedExtIpaPause | null {
  const trimmed = token.trim();
  if (!trimmed) return null;
  const dotMatch = EXTIPA_DOT_PAUSE_RE.exec(trimmed);
  if (dotMatch) {
    const dots = dotMatch[1];
    if (dots === '.') {
      return { kind: 'short', durationMs: IPA_SHORT_PAUSE_MS, phraseEnd: false, timed: false };
    }
    if (dots === '..') {
      return { kind: 'medium', durationMs: IPA_MEDIUM_PAUSE_MS, phraseEnd: true, timed: false };
    }
    return { kind: 'long', durationMs: IPA_LONG_PAUSE_MS, phraseEnd: true, timed: false };
  }
  const unitMatch = EXTIPA_UNIT_PAUSE_RE.exec(trimmed);
  if (unitMatch) {
    const val = Number(unitMatch[1]);
    const unit = unitMatch[2].toLowerCase();
    const rawMs = unit.startsWith('ms') ? Math.round(val) : Math.round(val * 1000);
    const durationMs = Math.max(0, Math.min(EXTIPA_TIMED_PAUSE_MAX_MS, rawMs));
    return {
      kind: 'timed',
      durationMs,
      phraseEnd: durationMs >= IPA_MEDIUM_PAUSE_MS,
      timed: true,
    };
  }
  const decMatch = EXTIPA_DECIMAL_PAUSE_RE.exec(trimmed);
  if (decMatch) {
    const rawMs = Math.round(Number(decMatch[1]) * 1000);
    const durationMs = Math.max(0, Math.min(EXTIPA_TIMED_PAUSE_MAX_MS, rawMs));
    return {
      kind: 'timed',
      durationMs,
      phraseEnd: durationMs >= IPA_MEDIUM_PAUSE_MS,
      timed: true,
    };
  }
  return null;
}

export function hasExtIpaPause(text: string): boolean {
  return EXTIPA_ANY_RE.test(text);
}

export function matchExtIpaPauseAt(text: string, index: number): string | null {
  EXTIPA_ANCHORED_RE.lastIndex = index;
  const m = EXTIPA_ANCHORED_RE.exec(text);
  return m ? m[0] : null;
}

export function stripExtIpaPauses(text: string): string {
  return text.replace(EXTIPA_GLOBAL_RE, ' ');
}

export type ProsodyLangHint = 'zh' | 'en' | 'ja' | 'ko' | 'ar' | 'fa' | 'ipa';
export type BracketLanguageTag = ProsodyLangHint | 'yue' | 'ltc' | 'es' | 'other' | 'auto';

const BRACKET_LANG_ALIASES: Record<string, BracketLanguageTag> = {
  '中文': 'zh', '普通话': 'zh', '汉语': 'zh', '国语': 'zh', '华语': 'zh', '官话': 'zh',
  'zh': 'zh', 'zh-cn': 'zh', 'cmn': 'zh', 'mandarin': 'zh', 'chinese': 'zh',
  '中古': 'ltc', '中古汉语': 'ltc', '切韵': 'ltc', '广韵': 'ltc', '拟音': 'ltc',
  'ltc': 'ltc', 'mc': 'ltc', 'qieyun': 'ltc', 'guangyun': 'ltc',
  'pboc': 'ltc', 'nulll': 'ltc', 'nulll上古': 'ltc', 'nulll拟音': 'ltc', '上古': 'ltc', '上古汉语': 'ltc', '上古pboc': 'ltc',
  '沙加尔': 'ltc', '沙加尔上古': 'ltc', 'sagart': 'ltc',
  '王力上古': 'ltc',
  '李方桂': 'ltc', '李方桂上古': 'ltc',
  '郑张上古': 'ltc',
  '白一平': 'ltc', 'bs2014': 'ltc',
  'ocm': 'ltc', '许思莱上古': 'ltc', '最小上古音': 'ltc',
  '东汉': 'ltc', '东汉音': 'ltc', '后汉音': 'ltc', 'lhan': 'ltc',
  'unt切韵': 'ltc', 'unt拟音': 'ltc',
  'msoeg': 'ltc', 'msoeg拟音': 'ltc',
  '古韵': 'ltc', '古韵拟音': 'ltc', 'polyhedron': 'ltc',
  '古韵2022': 'ltc', 'polyhedron2022': 'ltc',
  '古韵2014': 'ltc', 'polyhedron2014': 'ltc', 'polyhedron-2014': 'ltc',
  '郑张': 'ltc', '郑张中古': 'ltc', 'zhengzhang': 'ltc',
  '潘悟云': 'ltc', 'panwuyun': 'ltc',
  '王力': 'ltc', '王力中古': 'ltc', 'wangli': 'ltc',
  '高本汉': 'ltc', 'karlgren': 'ltc',
  '盛唐': 'ltc', '平水韵': 'ltc', '盛唐拟音': 'ltc',
  '中唐': 'ltc', '韵图': 'ltc', '中唐拟音': 'ltc',
  '北宋': 'ltc', '声音唱和图': 'ltc', '北宋拟音': 'ltc',
  '蒙古字韵': 'ltc', '八思巴字': 'ltc',
  '中原音韵': 'ltc',
  '老国音': 'ltc', '民国国音': 'ltc',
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
  '法语': 'other', '法文': 'other', 'fr': 'other', 'french': 'other',
  '德语': 'other', '德文': 'other', 'de': 'other', 'german': 'other',
  '俄语': 'other', '俄文': 'other', 'ru': 'other', 'russian': 'other',
  '泰语': 'other', '泰文': 'other', 'th': 'other', 'thai': 'other',
  '越南语': 'other', '越语': 'other', '越文': 'other', 'vi': 'other', 'vietnamese': 'other',
  '意大利语': 'other', '意语': 'other', '意文': 'other', 'it': 'other', 'italian': 'other',
  '葡萄牙语': 'other', '葡语': 'other', '葡文': 'other', 'pt': 'other', 'portuguese': 'other',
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
  const key = foldZhTradToSimp(m[1].normalize('NFC').trim()).toLowerCase().replace(/\s+/gu, '');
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
 * Split a contiguous IPA syllable run:
 *  1) right before internal leading suprasegmentals (`ˈ`, `ˌ`, `ꜛ`, `ꜜ`, `↗`, `↘`) when phonetic
 *     segments exist on both sides (e.g. `paˈta` -> `['pa', 'ˈta']`, `ˌfoʊnəˈtɪʃən` -> `['ˌfoʊnə', 'ˈtɪʃən']`,
 *     `paꜜta` -> `['pa', 'ꜜta']`, while preserving trailing `pa↗` intact);
 *  2) right after a trailing Chao/superscript tone contour cluster whenever another phonetic segment follows;
 *  3) between multiple combining tone marks (e.g. `pátà` -> `['pá', 'tà']`) using single-consonant MOP.
 */
const INTERNAL_SUPRA_SPLIT_RE = /(?<=[^\sˈˌꜛꜜ↗↘])(?=[ˈˌꜛꜜ↗↘]+[^\sˈˌꜛꜜ↗↘])/gu;
const TONE_CONTOUR_SPLIT_RE =
  /(?<=[^\s˥˦˧˨˩꜒꜓꜔꜕꜖⁰¹²³⁴⁵⁶⁷⁸⁹()‿])((?:(?:[˥˦˧˨˩꜒꜓꜔꜕꜖][\u0330\u0324]*|[⁰¹²³⁴⁵⁶⁷⁸⁹])+(?:\((?:[˥˦˧˨˩꜒꜓꜔꜕꜖][\u0330\u0324]*|[⁰¹²³⁴⁵⁶⁷⁸⁹])+\))?)|(?:\((?:[˥˦˧˨˩꜒꜓꜔꜕꜖][\u0330\u0324]*|[⁰¹²³⁴⁵⁶⁷⁸⁹])+\)))(?=[^\s˥˦˧˨˩꜒꜓꜔꜕꜖⁰¹²³⁴⁵⁶⁷⁸⁹()‿\u0330\u0324])/gu;
const COMBINING_TONE_MARK_RE = /[\u0300\u0301\u0302\u0304\u030b\u030c\u030f\u1dc4-\u1dc9]/u;
const IPA_UNIT_MODIFIER_RE = /[\p{M}ʰʱʷꟹᵝʲᶨˠˤʶˀˁᵚᶤ˞ʴʼⁿˡːˑ˘˔˕˖˗˓˒˚ˬ˭ᶿᵡᵠᵞᵟᵊᶣᶹ]/u;

function splitByInternalSuprasegmentals(syl: string): string[] {
  if (!/[ˈˌꜛꜜ↗↘]/u.test(syl)) return [syl];
  const rawParts = syl.split(INTERNAL_SUPRA_SPLIT_RE).filter(Boolean);
  if (rawParts.length <= 1) return [syl];
  const merged: string[] = [];
  for (const part of rawParts) {
    if (merged.length > 0 && !hasPhoneticSegmentBase(part)) {
      merged[merged.length - 1] += part;
    } else if (merged.length > 0 && !hasPhoneticSegmentBase(merged[merged.length - 1])) {
      merged[merged.length - 1] += part;
    } else {
      merged.push(part);
    }
  }
  return merged;
}

function splitByCombiningToneMarks(syl: string): string[] {
  const hasCedilla = syl.includes('ç');
  const protectedSrc = hasCedilla ? syl.replaceAll('ç', '\ue000') : syl;
  const nfd = protectedSrc.normalize('NFD');
  if (!COMBINING_TONE_MARK_RE.test(nfd)) return [syl];

  const glyphs = Array.from(nfd);
  const units: string[] = [];
  const markedUnitIndices: number[] = [];
  let i = 0;
  while (i < glyphs.length) {
    let unit = glyphs[i++];
    // Attach leading prosody marks to the following base glyph
    if (LEADING_IPA_SUPRA_RE.test(unit) && i < glyphs.length) {
      unit += glyphs[i++];
    }
    while (i < glyphs.length) {
      const ch = glyphs[i];
      if (IPA_UNIT_MODIFIER_RE.test(ch)) {
        unit += ch;
        i++;
        if ((ch === '͡' || ch === '͜' || ch === '͢') && i < glyphs.length) {
          unit += glyphs[i++];
        }
        continue;
      }
      break;
    }
    if (COMBINING_TONE_MARK_RE.test(unit)) {
      markedUnitIndices.push(units.length);
    }
    units.push(unit);
  }
  if (markedUnitIndices.length < 2) return [syl];

  const cutBefore = new Set<number>();
  for (let k = 1; k < markedUnitIndices.length; k++) {
    const prevIdx = markedUnitIndices[k - 1];
    const currIdx = markedUnitIndices[k];
    if (currIdx <= prevIdx + 1) {
      cutBefore.add(currIdx);
    } else {
      cutBefore.add(currIdx - 1);
    }
  }

  const out: string[] = [];
  let buf = '';
  for (let uIdx = 0; uIdx < units.length; uIdx++) {
    if (cutBefore.has(uIdx) && buf) {
      const restored = (hasCedilla ? buf.replaceAll('\ue000', 'ç') : buf).normalize('NFC');
      out.push(restored);
      buf = '';
    }
    buf += units[uIdx];
  }
  if (buf) {
    const restored = (hasCedilla ? buf.replaceAll('\ue000', 'ç') : buf).normalize('NFC');
    out.push(restored);
  }
  return out.length > 0 ? out : [syl];
}

function splitByToneContours(syl: string): string[] {
  const afterSupra = splitByInternalSuprasegmentals(syl);
  const afterChao = afterSupra.flatMap((chunk) =>
    /[˥˦˧˨˩꜒꜓꜔꜕꜖⁰¹²³⁴⁵⁶⁷⁸⁹]/u.test(chunk)
      ? chunk
          .replace(TONE_CONTOUR_SPLIT_RE, '$1\0')
          .split('\0')
          .filter(Boolean)
      : [chunk],
  );
  return afterChao.flatMap(splitByCombiningToneMarks);
}

/**
 * Characters that unambiguously mark bare phonetic/IPA notation (never ordinary English orthography):
 *  - IPA extensions, spacing modifiers, superscript tone digits, Chao tone bars, left-stem sandhi bars,
 *    combining diacritics on phonetic bases, tie bars, stress/length/step/intonation marks.
 */
const BARE_IPA_MARKER_RE =
  /[ɐ-ʯᴀ-ᶿꟹꭧꭦꞎ𝼅⁰¹²³⁴⁵⁶⁷⁸⁹˥˦˧˨˩꜒꜓꜔꜕꜖ˈˌːˑʰʱʷᵝʲᶨᶣᶹˠˤʶˀˁᵚᶤ˞̚ʼⁿˡ˔˕˖˗˓˒˚ˬ˭˘͜͡‿ꜛꜜ↗↘θðβɸχʁħʕʡʢʘǀǃǂǁɓɗʄɠʛɱɳȵɲɴȶȡɬɮʋɹɻɰɭʎʟɾɽʀʙɚɝɪʏʊɛœøɯɤʌɑɒɔəɨʉɶɘɵɜɞɿʅ]|[\u0300-\u036F\u1DC0-\u1DFF]/u;

const PHONETIC_PRECOMPOSED_RE = /[ḁḛḭṵṳȃȇȋȏȗȁȅȉȍȕăĕĭŏŭāēīōūǎěǐǒǔ]/u;
const PRECOMPOSED_NASAL_VOWEL_RE = /[ãẽĩõũ]/u;
const EURO_ORTHO_ACCENT_RE = /[áéíóúýàèìòùâêîôûäëïöüÿñçå]/iu;
const PORTUGUESE_NASAL_DIPHTHONG_RE = /ão|ães|ões|ãe|õe/u;
const PAREN_TONE_BAR_RE = /\([˥˦˧˨˩꜒꜓꜔꜕꜖⁰¹²³⁴⁵⁶⁷⁸⁹]+\)/u;

export function looksLikeBareIpaToken(token: string): boolean {
  if (!token || pauseMark.test(token)) return false;
  if (/^\d+$/u.test(token)) return false;
  if (!hasPhoneticSegmentBase(token)) return false;
  if (BARE_IPA_MARKER_RE.test(token) || PAREN_TONE_BAR_RE.test(token) || PHONETIC_PRECOMPOSED_RE.test(token)) {
    return true;
  }
  if (
    PRECOMPOSED_NASAL_VOWEL_RE.test(token)
    && !/[A-Z]/u.test(token)
    && !EURO_ORTHO_ACCENT_RE.test(token)
    && !PORTUGUESE_NASAL_DIPHTHONG_RE.test(token)
    && Array.from(token).length <= 4
  ) {
    return true;
  }
  return false;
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
 *  - IPA syllable break `.` (e.g. `ˈfəʊ.nɪ.tɪks`, `ɹi.ækt`, `ˈnɔməl.`) and whitespace inside `[...]`
 *    split adjacent syllables with `0 ms` continuous coarticulation (`IPA_SPACE_PAUSE_MS = 0`).
 *  - IPA linking arc `‿` attaches to the preceding syllable so zero-gap linking (`linkedToNext`) is preserved.
 *  - extIPA `(.)` emits `80 ms` short pause (`phraseEnd: false`).
 *  - IPA minor group `|` / extIPA `(..)` / `,` / `;` emit `180 ms` (`phraseEnd: true`).
 *  - IPA major group `‖` / extIPA `(...)` emit `350 ms` (`phraseEnd: true`).
 *  - extIPA timed pauses (`(0.5s)`, `(250ms)`, `(1.3 sec)`) emit exact millisecond pauses (up to `5000 ms`).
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
    .replace(/(?<=[^\s,，、：:;；·!?。！？….\u25cc])\u25cc(?=[\p{M}ʰʱʷꟹᵝʲᶨˠˤʶˀˁᵚᶤ˞ʼⁿˡːˑ˘˔˕˖˗˓˒˚ˬ˭ᶿᵡᵠᵞᵟᵊᶣᶹ])/gu, '');
  if (!trimmed) return out;

  const ipaPiecesRe = new RegExp(
    `(?:${EXTIPA_PAUSE_SOURCE})|(?:[^\\s,，、：:;；!?。！？…|‖(（]+(?:\\([˥˦˧˨˩꜒꜓꜔꜕꜖⁰¹²³⁴⁵⁶⁷⁸⁹]+\\))?)+|[,，、：:;；!?。！？…|‖]+|\\s+|[()（）]`,
    'gu',
  );
  // Match extIPA pauses first (preserving internal spaces like `(1.3 sec)`), then phonetic runs with
  // optional parenthesized sandhi contours like `(˦˥˦꜓꜓)`, pause punctuation (`|` and `‖`), or whitespace.
  const pieces = trimmed.match(ipaPiecesRe) ?? [];

  let pendingSpace = false;
  let pendingPrefix = '';

  const attachLiaisonToPrev = () => {
    const prev = out.at(-1);
    if (prev && startsIpa(prev) && !prev.endsWith('‿]') && !prev.endsWith('‿］')) {
      out[out.length - 1] = `[${prev.slice(1, -1)}‿]`;
    }
    pendingSpace = false;
  };
  const flushTrailingIntonationPrefix = () => {
    if (!pendingPrefix) return;
    const trailingInton = pendingPrefix.match(/[↗↘]+/gu)?.join('') ?? '';
    if (trailingInton) {
      const prev = out.at(-1);
      if (prev && startsIpa(prev)) {
        out[out.length - 1] = `[${prev.slice(1, -1)}${trailingInton}]`;
      }
    }
    pendingPrefix = '';
  };

  for (const piece of pieces) {
    if (/^\s+$/u.test(piece)) {
      if (preserveSpacePause) pendingSpace = true;
      continue;
    }
    if (/^[.·]+$/u.test(piece)) {
      // Standalone `.` / `·` inside `[...]` is strictly an IPA syllable break (0 ms), never a 350 ms pause.
      continue;
    }
    if (parseExtIpaPause(piece) !== null || pauseMark.test(piece)) {
      pendingSpace = false;
      flushTrailingIntonationPrefix();
      out.push(piece);
      continue;
    }
    if (piece === '‿') {
      attachLiaisonToPrev();
      continue;
    }
    if (LEADING_IPA_SUPRA_RE.test(piece)) {
      pendingPrefix += piece;
      continue;
    }
    const orphanDiacritic = /^(?:\u25cc)?([\p{M}ʰʱʷꟹᵝʲᶨˠˤʶˀˁᵚᶤ˞ʼⁿˡːˑ˘˔˕˖˗˓˒˚ˬ˭ᶿᵡᵠᵞᵟᵊᶣᶹ˥˦˧˨˩꜒꜓꜔꜕꜖⁰¹²³⁴⁵]+)$/u.exec(piece);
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

    if (piece.startsWith('‿')) {
      attachLiaisonToPrev();
    } else if (pendingSpace) {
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
      // Split on explicit IPA syllable break `.` or middle dot `·` inside `[...]` (0 ms),
      // then split adjacent tone-marked syllables (e.g. `kʰɛ˥ɕin˥tɕjəʊ˦˩xaʊ˨˩`, zero pause).
      const dotSyllables = wordChunk.split(/[.·]+/u).map((s) => s.trim()).filter(Boolean);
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
  }
  flushTrailingIntonationPrefix();
  return out;
}

/**
 * Inspect a whitespace/punctuation-only chunk (such as between VoQS braces) and extract
 * any pause directive (`pauseMark` or extIPA pause) without emitting phantom syllables.
 */
export function extractChunkOnlyPause(chunkText: string): ResolvedPauseDirective | null {
  const trimmed = chunkText.trim();
  if (!trimmed) return null;
  let toks: string[];
  try {
    toks =
      (trimmed.startsWith('[') && trimmed.endsWith(']')) || (trimmed.startsWith('［') && trimmed.endsWith('］'))
        ? splitIpaSpanTokens(trimmed.slice(1, -1))
        : speechTokens(trimmed);
  } catch {
    toks = [trimmed];
  }
  let durationMs = 0;
  let phraseEnd = false;
  let timed = false;
  let isQuestion = false;
  let matched = false;
  for (const tok of toks) {
    const ext = parseExtIpaPause(tok);
    if (ext) {
      matched = true;
      durationMs = Math.max(durationMs, ext.durationMs);
      if (ext.phraseEnd) phraseEnd = true;
      if (ext.timed) timed = true;
      continue;
    }
    if (pauseMark.test(tok)) {
      matched = true;
      const pMs = longPause.test(tok) ? IPA_LONG_PAUSE_MS : IPA_MEDIUM_PAUSE_MS;
      durationMs = Math.max(durationMs, pMs);
      phraseEnd = true;
      if (/[?？]/u.test(tok)) isQuestion = true;
    }
  }
  return matched ? { durationMs, phraseEnd, timed, isQuestion } : null;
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
  const rawRe = new RegExp(
    `【[^【】]{1,24}】|\\p{Script=Han}(?:\\([^()]{1,10}\\)|（[^（）]{1,10}）)?|(?:${EXTIPA_PAUSE_SOURCE})|\\d+|[^\\s\\p{Script=Han},，、：:;；!?。！？…|‖\\[\\]［］【】()（）/／\\\\"“”‘’《》「」『』〈〉]+(?:\\([˥˦˧˨˩꜒꜓꜔꜕꜖⁰¹²³⁴⁵⁶⁷⁸⁹]+\\))?|\\r?\\n|[^\\s]`,
    'gu',
  );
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
  // while preserving intact extIPA pause markers such as `好(.)世` or `好(0.5s)世`.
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
        if (parseExtIpaPause(rest) !== null) {
          normalizedRuns.push({ run: rest, hadSpaceBefore: false });
        } else {
          const sub = rest.match(/\p{Script=Han}|\d+|[\uac00-\ud7a3]+|[\p{Script=Latin}\p{M}]+(?:['’][\p{Script=Latin}\p{M}]+)*|[^\s]/gu) ?? [];
          for (const s of sub) normalizedRuns.push({ run: s, hadSpaceBefore: false });
        }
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
      (r) =>
        r.length > 1 &&
        !pauseMark.test(r) &&
        parseExtIpaPause(r) === null &&
        !/^\d+$/u.test(r) &&
        !/^\p{Script=Han}\([^()]+\)$/u.test(r),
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
      pauseMark.test(run) ||
      parseExtIpaPause(run) !== null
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
