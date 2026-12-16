/**
 * Speculative Future Beijing Mandarin Phonology — UntPhesoca《2075 年北京话音系（草）》.
 *
 * Source attribution:
 *   Author: UntPhesoca
 *   Title:  《2075 年北京话音系（草）》
 *   URL:    https://zhuanlan.zhihu.com/p/65458905 (Zhihu Zhuanlan)
 *
 * Epistemic classification: L4 Experimental / Speculative (`hiddenByDefault: true`).
 * Strictly derived deterministically from Beijing Mandarin Pinyin entries in `ipa-data.json`
 * following the author's published consonant, vowel, erhua, tone, and continuous tone-sandhi tables.
 */

import rawData from './ipa-data.json' with { type: 'json' };
import { normalizeReading as untReading } from './reading-repairs.ts';
import { addToneMark } from './state.ts';

export const BEIJING_2075_SOURCE_URL = 'https://zhuanlan.zhihu.com/p/65458905';

const TONE_MARKS_2075 = ['', '˥', '˧˦', '˨˩̰', '˥˧'] as const;

const Y_FINALS: Readonly<Record<string, string>> = {
  yi: 'i',
  ya: 'ia',
  yo: 'io',
  ye: 'ie',
  yao: 'iao',
  you: 'iu',
  yan: 'ian',
  yin: 'in',
  yang: 'iang',
  ying: 'ing',
  yong: 'iong',
  yu: 'ü',
  yue: 'üe',
  yuan: 'üan',
  yun: 'ün',
};

const W_FINALS: Readonly<Record<string, string>> = {
  wu: 'u',
  wa: 'ua',
  wo: 'uo',
  wai: 'uai',
  wei: 'ui',
  wan: 'uan',
  wen: 'un',
  wang: 'uang',
  weng: 'ueng',
};

const PALATAL_I_FINALS = new Set(['i', 'ia', 'io', 'ie', 'iao', 'iu', 'ian', 'in', 'iang', 'ing']);
const ROUNDED_U_FRONT_FINALS = new Set(['ü', 'üe', 'üan', 'ün', 'iong']);
const LABIAL_INITIALS = new Set(['b', 'p', 'm', 'f']);
const RETROFLEX_INITIALS = new Set(['zh', 'ch', 'sh', 'r']);

const BASE_FINALS_2075: Readonly<Record<string, string>> = {
  a: 'ɜ',
  ua: 'wɜ',
  ia: 'jɜ',
  e: 'ɯ̽',
  o: 'ʊ',
  uo: 'ʊ',
  io: 'jʊ',
  ie: 'ɪ',
  üe: 'ʏ',
  'ï1': 'ɘʴ',
  'ï2': 'ɘ̻˞',
  i: 'i̞',
  ü: 'øʏ̯',
  u: 'oʊ̯',
  ai: 'ɜɛ̯',
  uai: 'wəɛ̯',
  ei: 'ɛe̯',
  ui: 'wɛe̯',
  ao: 'ʌɔ̯',
  iao: 'jəɔ̯',
  ou: 'ɔo̯',
  iu: 'jɔo̯',
  an: 'ɜɹ̃',
  uan: 'wɞɹ̃',
  ian: 'ɪɹ̃',
  üan: 'ɥɵɹ̃',
  en: 'ɘ̯ɹ̩̃',
  un: 'wɵ̯ɹ̩̃',
  in: 'ȋ̞ɹ̩̃',
  ün: 'ø̯ɹ̩̃',
  ang: 'ʌɰ̃',
  uang: 'woɰ̃',
  iang: 'jəɰ̃',
  eng: 'ɤ̯ɯ̃',
  ong: 'o̯ũ',
  ing: 'jɘ̯ɯ̃',
  iong: 'ɥɵ̯ũ',
  ueng: 'ɤ̯ɯ̃',
  er: 'əɻ',
  m: 'm̩',
  n: 'n̩',
  ng: 'ŋ̍',
  hm: 'hm̩',
  hng: 'hŋ̍',
};

const W_ZERO_FINALS_2075: Readonly<Record<string, string>> = {
  u: 'oʋ',
  ua: 'ɜ',
  uo: 'ʊ',
  uai: 'əɛ̯',
  ui: 'ɛe̯',
  uan: 'ɞɹ̃',
  un: 'ɵ̯ɹ̩̃',
  uang: 'oɰ̃',
  ueng: 'ɤ̯ɯ̃',
};

const ERHUA_NON_APPLICABLE = new Set(['m', 'n', 'ng', 'hm', 'hng', 'er']);

const ERHUA_FINALS_2075: Readonly<Record<string, string>> = {
  a: 'əɻ',
  ai: 'əɻ',
  an: 'əɻ',
  ang: 'əɻ',
  ua: 'wɵɻ',
  uai: 'wɵɻ',
  uan: 'wɵɻ',
  uang: 'wɵɻ',
  ia: 'jɘɻ',
  ian: 'jɘɻ',
  iang: 'jɘɻ',
  üan: 'ɥɵɻ',
  e: 'ɘ̯ɻ̍',
  'ï1': 'ɘ̯ɻ̍',
  'ï2': 'ɘ̯ɻ̍',
  ei: 'ɘ̯ɻ̍',
  en: 'ɘ̯ɻ̍',
  eng: 'ɘ̯ɻ̍',
  o: 'wɵ̯ɻ̍',
  uo: 'wɵ̯ɻ̍',
  ui: 'wɵ̯ɻ̍',
  un: 'wɵ̯ɻ̍',
  ong: 'wɵ̯ɻ̍',
  ueng: 'wɵ̯ɻ̍',
  i: 'ȋ̞ɘ̯ɻ̍',
  ie: 'ȋ̞ɘ̯ɻ̍',
  in: 'ȋ̞ɘ̯ɻ̍',
  ing: 'ȋ̞ɘ̯ɻ̍',
  ü: 'ø̯ɻ̍',
  üe: 'ø̯ɻ̍',
  ün: 'ø̯ɻ̍',
  iong: 'ø̯ɻ̍',
  ao: 'ʌ˞ɵ̯˞',
  iao: 'jɚɵ̯˞',
  ou: 'ɔ˞ɵ̯˞',
  iu: 'jɔ˞ɵ̯˞',
  u: 'o˞ɵ̯˞',
};

const W_ZERO_ERHUA_2075: Readonly<Record<string, string>> = {
  ua: 'ɵɻ',
  uai: 'ɵɻ',
  uan: 'ɵɻ',
  uang: 'ɵɻ',
  uo: 'ɵ̯ɻ̍',
  ui: 'ɵ̯ɻ̍',
  un: 'ɵ̯ɻ̍',
  ueng: 'ɵ̯ɻ̍',
  u: 'o˞ɵ̯˞',
};

interface ParsedPinyin2075 {
  initial: string;
  final: string;
  isWZero: boolean;
  isRi: boolean;
  isRu: boolean;
}

function parsePinyin2075(rawPinyin: string, tone: number, char = ''): ParsedPinyin2075 | null {
  const repaired = untReading(rawPinyin, tone, char).pinyin.trim().toLowerCase().replace(/u:/g, 'ü').replace(/v/g, 'ü');
  if (!repaired || /\d/.test(repaired) || repaired === 'ashu' || repaired === 'be') return null;

  if (repaired in W_FINALS) {
    return { initial: '', final: W_FINALS[repaired], isWZero: true, isRi: false, isRu: false };
  }
  if (repaired in Y_FINALS) {
    return { initial: '', final: Y_FINALS[repaired], isWZero: false, isRi: false, isRu: false };
  }
  if (repaired === 'er' || repaired === 'm' || repaired === 'n' || repaired === 'ng' || repaired === 'hm' || repaired === 'hng') {
    return { initial: '', final: repaired, isWZero: false, isRi: false, isRu: false };
  }
  if (repaired === 'ri') {
    return { initial: '', final: 'ï2', isWZero: false, isRi: true, isRu: false };
  }
  if (repaired === 'ru') {
    return { initial: '', final: 'u', isWZero: false, isRi: false, isRu: true };
  }

  const m = /^(zh|ch|sh|[bpmfdtnlgkhjqxrzcs])(.*)$/u.exec(repaired);
  const initial = m ? m[1] : '';
  let final = m ? m[2] : repaired;

  if ((initial === 'j' || initial === 'q' || initial === 'x') && final.startsWith('u')) {
    final = `ü${final.slice(1)}`;
  }
  if (final === 'i' && (initial === 'z' || initial === 'c' || initial === 's')) {
    final = 'ï1';
  } else if (final === 'i' && (initial === 'zh' || initial === 'ch' || initial === 'sh' || initial === 'r')) {
    final = 'ï2';
  } else if (final === 'iou') {
    final = 'iu';
  } else if (final === 'uei') {
    final = 'ui';
  } else if (final === 'uen') {
    final = 'un';
  } else if (final === 'ê') {
    final = 'ie';
  }

  if (!(final in BASE_FINALS_2075)) return null;
  return { initial, final, isWZero: false, isRi: false, isRu: false };
}

function resolveInitial2075(parsed: ParsedPinyin2075): string {
  const { initial, final, isWZero } = parsed;
  if (isWZero) return 'ʋ';
  if (!initial) return '';
  switch (initial) {
    case 'b': return 'p';
    case 'p': return 'pʰ';
    case 'm': return 'm';
    case 'f': return 'f';
    case 'd': return 't';
    case 't': return 'tʰ';
    case 'n':
      return PALATAL_I_FINALS.has(final) || ROUNDED_U_FRONT_FINALS.has(final) ? 'ɲ˖' : 'n';
    case 'l': return 'l̠';
    case 'g': return 'q';
    case 'k': return 'qʰ';
    case 'h': return 'χ';
    case 'j':
      return ROUNDED_U_FRONT_FINALS.has(final) ? 't͡ɕˢ' : 't͡s';
    case 'q':
      return ROUNDED_U_FRONT_FINALS.has(final) ? 't͡ɕˢʰ' : 't͡sʰ';
    case 'x':
      return ROUNDED_U_FRONT_FINALS.has(final) ? 'ɕˢ' : 's';
    case 'zh': return 't͡ʃ˞';
    case 'ch': return 't͡ʃ˞ʰ';
    case 'sh': return 'ʃ˞';
    case 'r': return 'ɹ̠˞';
    case 'z': return 't͡s';
    case 'c': return 't͡sʰ';
    case 's': return 's';
    default: return '';
  }
}

/**
 * Transcribe a single Standard Beijing Mandarin Pinyin syllable + tone into
 * UntPhesoca's《2075 年北京话音系（草）》narrow IPA (with optional erhua).
 */
export function beijing2075Transcription(
  pinyin: string,
  tone: number,
  char = '',
  erhua = false,
): string | null {
  const repaired = untReading(pinyin, tone, char);
  const parsed = parsePinyin2075(repaired.pinyin, repaired.tone, char);
  if (!parsed) return null;

  const toneMark = TONE_MARKS_2075[repaired.tone] ?? '';

  if (erhua) {
    if (ERHUA_NON_APPLICABLE.has(parsed.final)) return null;
    if (parsed.isRi) return `ɘ̯ɻ̍${toneMark}`;
    if (parsed.isRu) return `o˞ɵ̯˞${toneMark}`;
    if (parsed.isWZero) {
      const rime = W_ZERO_ERHUA_2075[parsed.final];
      return rime ? `ʋ${rime}${toneMark}` : null;
    }
    const rime = ERHUA_FINALS_2075[parsed.final];
    if (!rime) return null;
    return `${resolveInitial2075(parsed)}${rime}${toneMark}`;
  }

  // Zero-initial rhoticized syllables explicitly listed in the article: 日 -> ɚ, 如 -> ɵ̻˞
  if (parsed.isRi) return `ɚ${toneMark}`;
  if (parsed.isRu) return `ɵ̻˞${toneMark}`;

  if (parsed.isWZero) {
    const rime = W_ZERO_FINALS_2075[parsed.final];
    if (!rime) return null;
    return `ʋ${rime}${toneMark}`;
  }

  const onset = resolveInitial2075(parsed);
  let rime = BASE_FINALS_2075[parsed.final];
  if (!rime) return null;

  if (parsed.final === 'u') {
    if (LABIAL_INITIALS.has(parsed.initial)) {
      rime = 'oʋ';
    } else if (RETROFLEX_INITIALS.has(parsed.initial)) {
      rime = 'ɵ̻˞';
    } else {
      rime = 'oʊ̯';
    }
  } else if (
    repaired.tone === 0 &&
    (char === '的' || char === '地' || char === '得' || char === '么' || char === '麼') &&
    (repaired.pinyin === 'de' || repaired.pinyin === 'me')
  ) {
    rime = 'ə';
  }

  return `${onset}${rime}${toneMark}`;
}

/**
 * Apply UntPhesoca 2075 Beijing continuous tone sandhi across a contiguous syllable sequence:
 *   - ˨˩̰ + ˨˩̰ → ˧˦ + ˨˩̰  (T3 + T3 -> T2 + T3)
 *   - ˥˧ + ˥˧ → ˥ + ˥˧    (T4 + T4 -> T1 + T4)
 */
export function applyBeijing2075ToneSandhi(syllables: readonly string[]): string[] {
  const out = [...syllables];
  for (let i = 0; i < out.length - 1; i++) {
    const cur = out[i];
    const next = out[i + 1];
    if (cur.endsWith('˨˩̰') && next.endsWith('˨˩̰')) {
      out[i] = `${cur.slice(0, -'˨˩̰'.length)}˧˦`;
    } else if (cur.endsWith('˥˧') && next.endsWith('˥˧')) {
      out[i] = `${cur.slice(0, -'˥˧'.length)}˥`;
    }
  }
  return out;
}

/** Representative erhua examples explicitly cited in UntPhesoca's article, exposed for dictionary search/audition. */
const ARTICLE_ERHUA_EXAMPLES: ReadonlyArray<readonly [string, string, number]> = [
  ['叉儿', 'cha', 1],
  ['盖儿', 'gai', 4],
  ['缸儿', 'gang', 1],
  ['花儿', 'hua', 1],
  ['馆儿', 'guan', 3],
  ['光儿', 'guang', 1],
  ['家儿', 'jia', 1],
  ['间儿', 'jian', 1],
  ['样儿', 'yang', 4],
  ['圈儿', 'quan', 1],
  ['歌儿', 'ge', 1],
  ['根儿', 'gen', 1],
  ['梗儿', 'geng', 3],
  ['波儿', 'bo', 1],
  ['棍儿', 'gun', 4],
  ['孔儿', 'kong', 3],
  ['阶儿', 'jie', 1],
  ['今儿', 'jin', 1],
  ['景儿', 'jing', 3],
  ['鱼儿', 'yu', 2],
  ['裙儿', 'qun', 2],
  ['熊儿', 'xiong', 2],
  ['包儿', 'bao', 1],
  ['角儿', 'jiao', 3],
  ['沟儿', 'gou', 1],
  ['球儿', 'qiu', 2],
  ['屋儿', 'wu', 1],
];

export interface Beijing2075LexiconData {
  readonly positions: ReadonlyMap<
    string,
    {
      readonly posId: string;
      readonly desc: string;
      readonly fanqie: string;
      readonly initial: string;
      readonly final: string;
      readonly division: string;
      readonly kaihe: string;
      readonly chongniu: string;
      readonly tone: string;
      readonly qingzhuo: string;
    }
  >;
  readonly chars: ReadonlyMap<string, { readonly char: string; readonly tradOrigin: string; readonly posIds: readonly string[] }>;
  readonly words: ReadonlyMap<string, readonly string[]>;
  readonly readings: ReadonlyMap<string, { readonly ipa: string; readonly extraNote: string }>;
  readonly maxWordLen: number;
}

let cachedData: Beijing2075LexiconData | null = null;

/** Build and cache the full in-memory lexicon for《2075 年北京话音系（草）》from bundled `ipa-data.json`. */
export function buildBeijing2075LexiconData(): Beijing2075LexiconData {
  if (cachedData) return cachedData;

  const positions = new Map<
    string,
    {
      readonly posId: string;
      readonly desc: string;
      readonly fanqie: string;
      readonly initial: string;
      readonly final: string;
      readonly division: string;
      readonly kaihe: string;
      readonly chongniu: string;
      readonly tone: string;
      readonly qingzhuo: string;
    }
  >();
  const readings = new Map<string, { readonly ipa: string; readonly extraNote: string }>();
  const charBuckets = new Map<string, { posIds: string[]; seenIpa: Set<string> }>();
  const words = new Map<string, readonly string[]>();

  let seq = 0;
  const addEntry = (word: string, ipa: string, note: string) => {
    let bucket = charBuckets.get(word);
    if (!bucket) {
      bucket = { posIds: [], seenIpa: new Set<string>() };
      charBuckets.set(word, bucket);
    }
    if (bucket.seenIpa.has(ipa)) return;
    bucket.seenIpa.add(ipa);
    const posId = `bj2075_${++seq}`;
    bucket.posIds.push(posId);
    readings.set(posId, { ipa, extraNote: note });
    positions.set(posId, {
      posId,
      desc: note,
      fanqie: '',
      initial: '',
      final: '',
      division: '',
      kaihe: '',
      chongniu: '',
      tone: '',
      qingzhuo: '',
    });
  };

  // Explicit syllabic non-erhua readings highlighted in UntPhesoca's article come first for those characters.
  addEntry('你', 'n̩˨˩̰', 'nǐ · 2075 不可儿化音节');
  addEntry('您', 'n̻̍ʲ˧˦', 'nín · 2075 不可儿化音节');
  addEntry('嗯', 'ŋ̍˥˧', 'ng · 2075 不可儿化音节');
  addEntry('姆', 'm̩˨˩̰', 'mǔ (～们) · 2075 不可儿化音节');

  const rows = (rawData as { rows: Array<Array<string | number | null>> }).rows;
  for (const row of rows) {
    const ch = String(row[0] ?? '');
    const tone = Number(row[1]);
    const pinyin = String(row[2] ?? '');
    if (!ch || !pinyin) continue;
    const ipa = beijing2075Transcription(pinyin, tone, ch, false);
    if (!ipa) continue;
    const displayPy = addToneMark(pinyin.replace(/v/g, 'ü'), tone);
    addEntry(ch, ipa, `现代北京话 ${displayPy}`);
  }

  for (const [word, py, tone] of ARTICLE_ERHUA_EXAMPLES) {
    const ipa = beijing2075Transcription(py, tone, word[0], true);
    if (!ipa) continue;
    const displayPy = `${addToneMark(py.replace(/v/g, 'ü'), tone)}r`;
    addEntry(word, ipa, `儿化示例 · ${displayPy}`);
  }

  const chars = new Map<string, { readonly char: string; readonly tradOrigin: string; readonly posIds: readonly string[] }>();
  for (const [ch, bucket] of charBuckets.entries()) {
    chars.set(ch, { char: ch, tradOrigin: ch, posIds: bucket.posIds });
  }

  cachedData = {
    positions,
    chars,
    words,
    readings,
    maxWordLen: 1,
  };
  return cachedData;
}
