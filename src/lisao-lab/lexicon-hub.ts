/**
 * Hybrid Historical & Sinitic Dialect Lexicon Hub for the Custom Text Batch Synthesis Lab.
 *
 * 1. Built-in Compliant Open-Source Core (Zero Upload Required):
 *    - 21 Historical Chinese schemes (`mc-qieyun-v1`: Old Chinese, Later Han, Qieyun/Guangyun,
 *      High/Mid Tang, N.Song, Mongol, Zhongyuan, ONP)
 *    - Standard Mandarin (`@vocalcut/g2p` Beijing narrow IPA)
 *    - Hong Kong Cantonese (`yue-jyutping-v1` + narrow Zee 1999 IPA)
 *    - 4 Full Sinitic dialects (`sinitic-dialects-v1`: Taiwan Minnan, Meihui Hakka, Shanghai Wu, Chengdu SW Mandarin)
 *    - 18 Peking University dialect points (`sinitic-dialects-v1/beida-18.tsv.gz`)
 *
 * 2. Local Offline BYOD Unlock (100% Browser-Local, Zero Bytes Uploaded):
 *    - Parses user-dropped《汉字音典》`.apk` or `mcpdict.db` via `Sqlite3Fts5Reader`
 *    - Uses `src/data/mcpdict-cleaner.ts` (`CLEANER_VERSION = 3`) for 1:1 phonological cleaning
 *      (preserving faithful `displayIpa` alongside acoustically normalized `synthIpa`)
 *    - Screens all qualifying varieties (zero missing chars, zero missing tones, zero non-pulmonic
 *      implosives/ejectives/clicks, modern `/r/ -> ɻ` retroflex correction).
 */

import {
  addToneMark,
  convertText,
  foldZhTradToSimp,
  HISTORICAL_CHINESE_SCHEMES,
  jyutpingToNarrowIpa,
  loadHistoricalChineseDictionary,
  loadSiniticDialectDictionary,
  loadTraditionalToVariantsMap,
  lookupCantoneseHanRun,
  lookupHistoricalCharDetails,
  lookupHistoricalChineseHanRun,
  lookupSiniticDialectHanRun,
  variantsFor,
  zhScriptFallbackChars,
  type CantoneseLexicon,
  type HistoricalChineseLexicon,
  type HistoricalChineseSchemeId,
  type SiniticDialectId,
  type SiniticDialectLexicon,
} from '@vocalcut/g2p';
import {
  BUILTIN_HISTORICAL_DUPLICATE_RULES,
  fillHistoricalEmptyTones,
  GY_PACKED_SLOTS,
  HISTORICAL_INFO_RE,
  IPA_EXEMPT_NAME_RE,
  NON_IPA_INFO_RE,
  NON_SINITIC_OR_ORTHO_PART_RE,
  normalizeMcpDictItemCell,
  parseMcpTonesJson,
  probeMcpDialectSamples,
  STANDALONE_HISTORICAL_KEYS,
  ZT_PACKED_SLOTS,
  ZYYY_PACKED_SLOTS,
  type McpIndexedItem,
  type McpTonesMap,
} from '@/data/mcpdict-cleaner';
import {
  openLocalMcpDictFile,
  type McpDictContentRow,
  type OpenLocalMcpDictProgress,
  type Sqlite3Fts5Reader,
} from './sqlite3-fts5-reader';
import {
  getActiveLabLang,
  labT,
  localizeLabFootnote,
  normalizeLabLang,
  type LisaoLabLang,
} from './lab-i18n';

export interface ParsedSentenceToken {
  readonly type: 'han' | 'punct';
  readonly char: string;
  readonly hanIndex?: number;
  readonly pauseAfterMs?: number;
}

export interface ParsedCustomSentence {
  readonly rawText: string;
  readonly cleanText: string;
  readonly hanChars: readonly string[];
  readonly tokens: readonly ParsedSentenceToken[];
}

export interface ScreenedSyllableCandidate {
  /** Faithful source IPA (e.g.《汉字音典》notation); always populated by `LexiconHub`. */
  readonly displayIpa?: string;
  /** Acoustically normalized synthesis IPA; always populated by `LexiconHub`. */
  readonly synthIpa?: string;
  /** Synthesis IPA (`synthIpa`), kept required for backward compatibility. */
  readonly ipa: string;
  readonly raw: string;
  readonly toneLevels: string;
  readonly note?: string;
  readonly variantTag?: string;
}

export interface ScreenedSyllableReading {
  readonly char: string;
  readonly displayIpa: string;
  readonly rawIpa: string;
  readonly synthIpa: string;
  readonly toneLevels: string;
  readonly retroflexFixed: boolean;
  readonly candidates: readonly ScreenedSyllableCandidate[];
}

export interface CustomVarietyMatch {
  readonly id: string;
  readonly source: 'builtin' | 'mcpdict';
  readonly kind: 'historical' | 'dialect';
  readonly title: string;
  readonly seal: string;
  readonly subtitle: string;
  readonly category: string;
  readonly partition: string;
  readonly subPartition: string;
  readonly province: string;
  readonly regionTag: string;
  readonly isIsland: boolean;
  readonly isNaturalIntonation: boolean;
  readonly toneNote: string;
  readonly footnoteText: string;
  readonly wordCount: number;
  readonly previewIpa: string;
  readonly syllables: readonly ScreenedSyllableReading[];
  readonly sortOrder: number;
}

export interface ScreeningSummary {
  readonly sentence: ParsedCustomSentence;
  readonly items: readonly CustomVarietyMatch[];
  readonly historicalCount: number;
  readonly dialectCount: number;
  readonly builtinCount: number;
  readonly mcpdictCount: number;
  readonly excludedMissingCharOrTone: number;
  readonly excludedNonPulmonic: number;
  readonly mcpdictLoaded: boolean;
  readonly elapsedMs: number;
}

const HAN_CHAR_RE = /\p{Script=Han}/u;
const PAUSE_SHORT_RE = /^[，,、：:；;—\-·]$/u;
const PAUSE_LONG_RE = /^[。！？!?.…]$/u;
const NON_PULMONIC_RE = /[ɓɗᶑʄɠʛʼʘǀǃǂǁ]/u;
const CHAO_TAIL_RE = /([˩˨˧˦˥⁰]+)$/u;
const CHAO_TO_DIGIT: Readonly<Record<string, string>> = {
  '˩': '1',
  '˨': '2',
  '˧': '3',
  '˦': '4',
  '˥': '5',
  '⁰': '0',
};
const MANDARIN_TONE_CHAO: Readonly<Record<number, string>> = {
  0: '⁰',
  1: '˥˥',
  2: '˧˥',
  3: '˨˩˦',
  4: '˥˩',
};
const HTML_TAG_RE = /<[^>]+>/gu;
const SKIP_INFO_KEYS = new Set(['漢字', '汉字', 'unicode', 'hz', 'variants', '說文', '說文解字']);

const PROVINCE_TOKENS = [
  '黑龍江', '黑龙江', '內蒙古', '内蒙古',
  '北京', '天津', '上海', '重慶', '重庆',
  '河北', '山西', '遼寧', '辽宁', '吉林',
  '江蘇', '江苏', '浙江', '安徽', '福建', '江西', '山東', '山东',
  '河南', '湖北', '湖南', '廣東', '广东', '廣西', '广西', '海南',
  '四川', '貴州', '贵州', '雲南', '云南', '西藏',
  '陝西', '陕西', '甘肅', '甘肃', '青海', '寧夏', '宁夏', '新疆',
  '香港', '澳門', '澳门', '臺灣', '台灣', '台湾', '海外',
];

export const MAX_CUSTOM_HAN_CHARS = 28;

/** Parse user text into Hanzi characters + punctuation pause tokens. */
export function parseCustomSentence(rawInput: string): ParsedCustomSentence {
  const trimmed = (rawInput || '').trim();
  const tokens: ParsedSentenceToken[] = [];
  const hanChars: string[] = [];

  for (const ch of Array.from(trimmed)) {
    if (HAN_CHAR_RE.test(ch)) {
      if (hanChars.length >= MAX_CUSTOM_HAN_CHARS) break;
      const hanIndex = hanChars.length;
      hanChars.push(ch);
      tokens.push({ type: 'han', char: ch, hanIndex });
    } else if (PAUSE_SHORT_RE.test(ch) || PAUSE_LONG_RE.test(ch)) {
      // Only keep punctuation between or after Hanzi, never duplicated consecutively
      if (hanChars.length > 0 && tokens[tokens.length - 1]?.type === 'han') {
        tokens.push({
          type: 'punct',
          char: ch,
          pauseAfterMs: PAUSE_LONG_RE.test(ch) ? 300 : 220,
        });
      }
    }
  }
  // Strip trailing punctuation from tokens if it's after the final Hanzi? Keep visual punct without adding pause
  const cleanText = tokens.map((t) => t.char).join('');
  return { rawText: trimmed, cleanText, hanChars, tokens };
}

/** Extract numeric Chao tone levels (e.g. `˧˥` -> `35`) from an IPA string. */
export function extractChaoDigits(ipa: string): string {
  const m = CHAO_TAIL_RE.exec(ipa.trim());
  if (!m) return '';
  let out = '';
  for (const ch of m[1]) {
    out += CHAO_TO_DIGIT[ch] ?? '';
  }
  return out;
}

/** Strip trailing Chao tone bars from an IPA string for phonetic body inspection. */
export function stripChaoTail(ipa: string): string {
  return ipa.trim().replace(CHAO_TAIL_RE, '').trim();
}

const GENUINE_TRILL_FLAP_RE = /五屯|東干|东干|白語|白语/u;

/**
 * Correct sinological `/r/` notation in modern Sinitic dialects to retroflex approximant `ɻ`
 * in `synthIpa` ONLY (e.g., `displayIpa: 'ər˧˥'` -> `synthIpa: 'əɻ˧˥'`), keeping `displayIpa`
 * faithful to the source notation for the dual-IPA UI (`[汉字音典] → [合成严式]`).
 * Leaves historical reconstructions, explicitly marked voiceless trills (`r̥`), and genuine
 * trill/flap systems (五屯 / 东干 / 白语) untouched.
 */
export function normalizeModernRetroflexR(
  displayIpa: string,
  synthIpa: string,
  isHistorical: boolean,
  langNameOrPartition = '',
): { displayIpa: string; synthIpa: string; fixed: boolean } {
  const cleanDisplay = displayIpa.normalize('NFC').trim();
  const cleanSynth = synthIpa.normalize('NFC').trim();
  if (isHistorical || !cleanSynth.includes('r') || GENUINE_TRILL_FLAP_RE.test(langNameOrPartition)) {
    return { displayIpa: cleanDisplay, synthIpa: cleanSynth, fixed: false };
  }
  // Keep `r̥` (voiceless trill) if present; replace plain sinological `r` with `ɻ` in synthIpa only
  const fixedSynth = cleanSynth.replace(/r(?!\u0325|\u030a)/gu, 'ɻ');
  return {
    displayIpa: cleanDisplay,
    synthIpa: fixedSynth,
    fixed: fixedSynth !== cleanSynth,
  };
}

/** Check whether a reading contains unsupported non-pulmonic consonants (implosives/ejectives/clicks). */
export function containsNonPulmonic(ipa: string): boolean {
  return NON_PULMONIC_RE.test(ipa);
}

/** Clean vertical title for the right full-moon poster column (2..6 CJK chars, zero ASCII clutter). */
function makeCleanVerticalTitle(rawName: string, fallbackShort: string): { title: string; seal: string } {
  const simp = foldZhTradToSimp(rawName).trim();
  // Remove parenthetical suffixes to extract seal if any
  let seal = '';
  const parenMatch = /[（(]([^）)]{1,18})[）)]/u.exec(simp);
  if (parenMatch) {
    seal = parenMatch[1].trim();
  }
  let base = simp
    .replace(/[（(][^）)]*[）)]/gu, '')
    .replace(/^.*·\s*/u, '')
    .replace(/拟音$/u, '')
    .replace(/话话$/u, '话')
    .replace(/\s+/gu, '')
    .trim();

  // Keep only CJK characters for the big vertical calligraphy column
  const cjkOnly = Array.from(base).filter((c) => HAN_CHAR_RE.test(c)).join('');
  if (cjkOnly.length >= 2 && cjkOnly.length <= 6) {
    return { title: cjkOnly, seal: seal.slice(0, 14) };
  }
  if (cjkOnly.length > 6) {
    return { title: cjkOnly.slice(0, 6), seal: seal.slice(0, 14) };
  }
  const fb = Array.from(foldZhTradToSimp(fallbackShort)).filter((c) => HAN_CHAR_RE.test(c)).join('');
  return {
    title: fb.slice(0, 6) || simp.slice(0, 6) || '方言',
    seal: (seal || fallbackShort).slice(0, 14),
  };
}

/* ============================================================================
 * Built-in Open-Source Historical & Dialect Metadata Presentation
 * ============================================================================ */

interface BuiltinHistoricalDisplay {
  readonly title: string;
  readonly seal: string;
  readonly subtitle: string;
  readonly category: string;
  readonly partition: string;
  readonly isNaturalIntonation: boolean;
  readonly toneNote: string;
  readonly sortOrder: number;
}

const BUILTIN_HIST_PRESENTATION: Readonly<Record<HistoricalChineseSchemeId, BuiltinHistoricalDisplay>> = {
  pboc: {
    title: '知乎新派上古',
    seal: 'PBOC · Nulll',
    subtitle: '上古拟音 · 知乎新派（PBOC / Nulll）',
    category: '拟音 · 上古汉语',
    partition: '上古汉语',
    isNaturalIntonation: true,
    toneNote: '上古拟音无声调，所有上古拟音采用统一平缓自然语调演示',
    sortOrder: 1,
  },
  'zhengzhang-oc': {
    title: '郑张上古',
    seal: '郑张尚芳',
    subtitle: '上古拟音 · 郑张尚芳（规则推导）',
    category: '拟音 · 上古汉语',
    partition: '上古汉语',
    isNaturalIntonation: true,
    toneNote: '上古拟音无声调，所有上古拟音采用统一平缓自然语调演示',
    sortOrder: 2,
  },
  'sagart2019-oc': {
    title: '沙加尔上古',
    seal: '2019 BS',
    subtitle: '上古拟音 · 沙加尔等核心词（2019）',
    category: '拟音 · 上古汉语',
    partition: '上古汉语',
    isNaturalIntonation: true,
    toneNote: '上古拟音无声调，所有上古拟音采用统一平缓自然语调演示',
    sortOrder: 3,
  },
  'schuessler-oc': {
    title: '许思莱上古',
    seal: 'OCM',
    subtitle: '上古拟音 · 许思莱最小上古音（OCM）',
    category: '拟音 · 上古汉语',
    partition: '上古汉语',
    isNaturalIntonation: true,
    toneNote: '上古拟音无声调，所有上古拟音采用统一平缓自然语调演示',
    sortOrder: 4,
  },
  'wangli-oc': {
    title: '王力上古',
    seal: '规则推导',
    subtitle: '上古拟音 · 王力（规则推导）',
    category: '拟音 · 上古汉语',
    partition: '上古汉语',
    isNaturalIntonation: true,
    toneNote: '上古拟音无声调，所有上古拟音采用统一平缓自然语调演示',
    sortOrder: 5,
  },
  'lifangkuei-oc': {
    title: '李方桂上古',
    seal: '规则推导',
    subtitle: '上古拟音 · 李方桂（规则推导）',
    category: '拟音 · 上古汉语',
    partition: '上古汉语',
    isNaturalIntonation: true,
    toneNote: '上古拟音无声调，所有上古拟音采用统一平缓自然语调演示',
    sortOrder: 6,
  },
  'schuessler-lhan': {
    title: '许思莱东汉',
    seal: 'LHan',
    subtitle: '东汉汉语 · 许思莱后汉音（LHan）',
    category: '拟音 · 东汉汉语',
    partition: '东汉汉语',
    isNaturalIntonation: false,
    toneNote: '声调说明：东汉四声未分阴阳（平˧ 上˧˥ 去˥˩ 入˧）',
    sortOrder: 7,
  },
  polyhedron: {
    title: '古韵拟音',
    seal: 'Polyhedron 2022',
    subtitle: '中古广韵 · Polyhedron 古韵拟音（2022 · 教程最新）',
    category: '拟音 · 中古广韵',
    partition: '中古广韵',
    isNaturalIntonation: false,
    toneNote: '声调说明：依 Polyhedron 第 19 课调值（平 ˧/˨、高短上 ˥/˦、去 ˦˩/˨˩、入 ˧/˨）合成',
    sortOrder: 10,
  },
  'polyhedron-2014': {
    title: '古韵拟音',
    seal: 'Polyhedron 2014',
    subtitle: '中古广韵 · Polyhedron 古韵拟音（2014 · 早期教程）',
    category: '拟音 · 中古广韵',
    partition: '中古广韵',
    isNaturalIntonation: false,
    toneNote: '声调说明：依 Polyhedron 早期教程阴阳八调（平 ˦/˨、升上 ˦˥/˨˥、去 ˦˩/˨˩、入 ˦/˨）合成',
    sortOrder: 10.5,
  },
  unt: {
    title: '切韵拟音',
    seal: 'unt 2026',
    subtitle: '中古广韵 · unt（2026）切韵拟音',
    category: '拟音 · 中古广韵',
    partition: '中古广韵',
    isNaturalIntonation: false,
    toneNote: '声调说明：依《切韵 / 广韵》阴阳八调合成',
    sortOrder: 11,
  },
  msoeg: {
    title: '切韵拟音',
    seal: 'msoeg V8',
    subtitle: '中古广韵 · msoeg V8 拟音',
    category: '拟音 · 中古广韵',
    partition: '中古广韵',
    isNaturalIntonation: false,
    toneNote: '声调说明：依《切韵 / 广韵》八调五度符合成',
    sortOrder: 12,
  },
  zhengzhang: {
    title: '郑张尚芳',
    seal: '中古广韵',
    subtitle: '中古广韵 · 郑张尚芳拟音',
    category: '拟音 · 中古广韵',
    partition: '中古广韵',
    isNaturalIntonation: false,
    toneNote: '声调说明：依《切韵 / 广韵》中古调类合成',
    sortOrder: 13,
  },
  panwuyun: {
    title: '潘悟云',
    seal: '2023',
    subtitle: '中古广韵 · 潘悟云（2023）拟音',
    category: '拟音 · 中古广韵',
    partition: '中古广韵',
    isNaturalIntonation: false,
    toneNote: '声调说明：依《广韵》平˧ 上˧˥ 去˥˩ 入˧ 四声调类合成',
    sortOrder: 14,
  },
  wangli: {
    title: '王力拟音',
    seal: '中古广韵',
    subtitle: '中古广韵 · 王力《汉语史稿》拟音',
    category: '拟音 · 中古广韵',
    partition: '中古广韵',
    isNaturalIntonation: false,
    toneNote: '声调说明：依《广韵》阴阳八调合成',
    sortOrder: 15,
  },
  karlgren: {
    title: '高本汉',
    seal: 'GSR',
    subtitle: '中古广韵 · 高本汉拟音',
    category: '拟音 · 中古广韵',
    partition: '中古广韵',
    isNaturalIntonation: false,
    toneNote: '声调说明：依《广韵》阴阳八调合成',
    sortOrder: 16,
  },
  'high-tang': {
    title: '盛唐平水韵',
    seal: 'unt',
    subtitle: '唐宋音系 · 盛唐平水韵拟音（unt）',
    category: '拟音 · 唐宋音系',
    partition: '唐宋音系',
    isNaturalIntonation: false,
    toneNote: '声调说明：盛唐通用语五度调类与无除阻入声尾',
    sortOrder: 20,
  },
  'mid-tang': {
    title: '中唐韵图',
    seal: 'unt',
    subtitle: '唐宋音系 · 中唐韵图拟音（unt）',
    category: '拟音 · 唐宋音系',
    partition: '唐宋音系',
    isNaturalIntonation: false,
    toneNote: '声调说明：依慧琳《一切经音义》及韵图音系合成',
    sortOrder: 21,
  },
  'n-song': {
    title: '北宋唱和图',
    seal: 'unt',
    subtitle: '唐宋音系 · 北宋声音唱和图拟音（unt）',
    category: '拟音 · 唐宋音系',
    partition: '唐宋音系',
    isNaturalIntonation: false,
    toneNote: '声调说明：依邵雍《声音唱和图》北宋中原调系合成',
    sortOrder: 22,
  },
  mongol: {
    title: '蒙古字韵',
    seal: 'unt 2023',
    subtitle: '元明近代 · 元代蒙古字韵拟音（unt 2023）',
    category: '拟音 · 元明近代',
    partition: '元明近代',
    isNaturalIntonation: true,
    toneNote: '八思巴字《蒙古字韵》原书无调值标注，采用统一平缓自然语调演示',
    sortOrder: 25,
  },
  zhongyuan: {
    title: '中原音韵',
    seal: 'unt 2021',
    subtitle: '元明近代 · 元代中原音韵拟音（unt 2021）',
    category: '拟音 · 元明近代',
    partition: '元明近代',
    isNaturalIntonation: false,
    toneNote: '声调说明：阴平˧ 阳平˧˥ 上声˨˩˦ 去声˥˩',
    sortOrder: 26,
  },
  onp: {
    title: '民国老国音',
    seal: '307587',
    subtitle: '元明近代 · 民国老国音拟音（赵元任标音 / 307587 推导）',
    category: '拟音 · 元明近代',
    partition: '元明近代',
    isNaturalIntonation: false,
    toneNote: '声调说明：含尖团分立与入声喉塞 ʔ 五声调值',
    sortOrder: 27,
  },
};

interface BuiltinDialectPresentation {
  readonly id: SiniticDialectId;
  readonly title: string;
  readonly seal: string;
  readonly subtitle: string;
  readonly partition: string;
  readonly subPartition: string;
  readonly province: string;
  readonly regionTag: string;
  readonly sortOrder: number;
}

const BUILTIN_DIALECT_PRESENTATIONS: readonly BuiltinDialectPresentation[] = [
  {
    id: 'cmn-cd',
    title: '四川成都话',
    seal: '蜀拼词表',
    subtitle: '西南官话 · 四川成都话',
    partition: '西南官话',
    subPartition: '成渝片',
    province: '四川',
    regionTag: '西南官话 · 四川成都',
    sortOrder: 110,
  },
  {
    id: 'wuu-sh',
    title: '上海吴语',
    seal: 'WikiPron',
    subtitle: '吴语 · 上海话',
    partition: '吴语',
    subPartition: '太湖片',
    province: '上海',
    regionTag: '吴语 · 上海太湖片',
    sortOrder: 120,
  },
  {
    id: 'hak-mh',
    title: '梅惠客家话',
    seal: '薪典词表',
    subtitle: '客家话 · 梅惠客语',
    partition: '客家话',
    subPartition: '粤台片',
    province: '广东',
    regionTag: '客家话 · 广东梅州',
    sortOrder: 130,
  },
  {
    id: 'nan-tw',
    title: '台湾闽南语',
    seal: 'iTaigi',
    subtitle: '闽语 · 台湾闽南语',
    partition: '闽语',
    subPartition: '闽南片',
    province: '台湾',
    regionTag: '闽语 · 台湾通行腔',
    sortOrder: 140,
  },
];

const BEIDA_POINT_META: Readonly<Record<string, { partition: string; province: string; title: string }>> = {
  北京: { partition: '北京官话', province: '北京', title: '北京官话' },
  济南: { partition: '冀鲁官话', province: '山东', title: '山东济南话' },
  沈阳: { partition: '东北官话', province: '辽宁', title: '辽宁沈阳话' },
  西安: { partition: '中原官话', province: '陕西', title: '陕西西安话' },
  成都: { partition: '西南官话', province: '四川', title: '北大成都话' },
  昆明: { partition: '西南官话', province: '云南', title: '云南昆明话' },
  合肥: { partition: '江淮官话', province: '安徽', title: '安徽合肥话' },
  揚州: { partition: '江淮官话', province: '江苏', title: '江苏扬州话' },
  苏州: { partition: '吴语', province: '江苏', title: '江苏苏州话' },
  温州: { partition: '吴语', province: '浙江', title: '浙江温州话' },
  长沙: { partition: '湘语', province: '湖南', title: '湖南长沙话' },
  南昌: { partition: '赣语', province: '江西', title: '江西南昌话' },
  梅县: { partition: '客家话', province: '广东', title: '北大梅县话' },
  广州: { partition: '粤语', province: '广东', title: '北大广州话' },
  阳江: { partition: '粤语', province: '广东', title: '广东阳江话' },
  厦门: { partition: '闽语', province: '福建', title: '福建厦门话' },
  潮州: { partition: '闽语', province: '广东', title: '广东潮州话' },
  福州: { partition: '闽语', province: '福建', title: '福建福州话' },
};

/* ============================================================================
 * Helpers for Built-in Asset Fetching & Cantonese / Beida-18 Parsing
 * ============================================================================ */

async function fetchGzipText(url: string, nodeRelPath?: string): Promise<string> {
  const isNode =
    typeof process !== 'undefined' &&
    Boolean(process.versions?.node) &&
    typeof window === 'undefined';
  if (isNode && nodeRelPath) {
    const [{ readFile }, { resolve }, { gunzipSync }] = await Promise.all([
      import(/* @vite-ignore */ 'node:fs/promises'),
      import(/* @vite-ignore */ 'node:path'),
      import(/* @vite-ignore */ 'node:zlib'),
    ]);
    const buf = await readFile(resolve(process.cwd(), nodeRelPath));
    return (buf[0] === 31 && buf[1] === 139 ? gunzipSync(buf) : buf).toString('utf8');
  }
  const resp = await fetch(url, { signal: AbortSignal.timeout(30_000) });
  if (!resp.ok) throw new Error(labT('hubFetchFail', { status: resp.status, url }));
  const blob = await resp.blob();
  const hdr = new Uint8Array(await blob.slice(0, 2).arrayBuffer());
  return hdr[0] === 31 && hdr[1] === 139
    ? await new Response(blob.stream().pipeThrough(new DecompressionStream('gzip'))).text()
    : await blob.text();
}

function parseTsvSpaceMap(text: string): Map<string, string[]> {
  const map = new Map<string, string[]>();
  for (const line of text.split(/\r?\n/u)) {
    if (!line) continue;
    const tab = line.indexOf('\t');
    if (tab <= 0) continue;
    const key = line.slice(0, tab);
    const values = line.slice(tab + 1).trim().split(/\s+/u).filter(Boolean);
    if (key && values.length) map.set(key, values);
  }
  return map;
}

interface BeidaPointLexicon {
  readonly pointKey: string;
  readonly displayCity: string;
  readonly chars: Map<string, string[]>;
  readonly words: Map<string, string[][]>;
  readonly maxWordLen: number;
}

function parseBeida18Points(tsvText: string): BeidaPointLexicon[] {
  const byPoint = new Map<string, { chars: Map<string, string[]>; words: Map<string, string[][]>; maxWordLen: number }>();
  for (const line of tsvText.split(/\r?\n/u)) {
    if (!line) continue;
    const parts = line.split('\t');
    const key = (parts[0] ?? '').trim();
    const rawIpas = (parts[1] ?? '').split('|').map((s) => s.trim()).filter(Boolean);
    const sep = key.indexOf(' · ');
    if (sep <= 0 || !rawIpas.length) continue;
    const pt = key.slice(0, sep).trim();
    const word = key.slice(sep + 3).trim();
    if (!word || !/^[\p{Script=Han}]+$/u.test(word)) continue;

    let bucket = byPoint.get(pt);
    if (!bucket) {
      bucket = { chars: new Map(), words: new Map(), maxWordLen: 1 };
      byPoint.set(pt, bucket);
    }
    const chars = Array.from(word);
    if (chars.length === 1) {
      let arr = bucket.chars.get(word);
      if (!arr) {
        arr = [];
        bucket.chars.set(word, arr);
      }
      for (const ipa of rawIpas) {
        const clean = ipa.replace(/\([^)]*\)/gu, '').trim();
        if (clean && !/\s/u.test(clean) && !arr.includes(clean)) arr.push(clean);
      }
    } else {
      for (const ipa of rawIpas) {
        const syls = ipa.replace(/\([^)]*\)/gu, '').trim().split(/\s+/u).filter(Boolean);
        if (syls.length !== chars.length) continue;
        bucket.maxWordLen = Math.max(bucket.maxWordLen, chars.length);
        if (!bucket.words.has(word)) {
          bucket.words.set(word, syls.map((s) => [s]));
        }
      }
    }
  }
  const out: BeidaPointLexicon[] = [];
  for (const [pt, b] of byPoint.entries()) {
    out.push({
      pointKey: pt,
      displayCity: foldZhTradToSimp(pt),
      chars: b.chars,
      words: b.words,
      maxWordLen: b.maxWordLen,
    });
  }
  return out;
}

/* ============================================================================
 * MCPDict Info Table Indexing (1:1 Parity with engine/mcpdict_bridge.py)
 * ============================================================================ */

function stripHtml(raw: unknown): string {
  return String(raw ?? '').replace(HTML_TAG_RE, '').trim();
}

function safeInt(raw: unknown): number {
  if (typeof raw === 'number' && Number.isFinite(raw)) return Math.trunc(raw);
  const s = String(raw ?? '').replace(/,/gu, '').trim();
  if (!s) return 0;
  const n = Number.parseInt(s, 10);
  return Number.isFinite(n) ? n : 0;
}

function extractProvince(rawProv: string, location: string): string {
  const cleanProv = foldZhTradToSimp(rawProv || '').replace(/(?:省|市|自治区|特别行政区)$/u, '').trim();
  if (cleanProv) return cleanProv;
  const loc = (location || '').trim();
  if (!loc) return '未标行政区';
  for (const prov of PROVINCE_TOKENS) {
    if (loc.includes(prov)) {
      return foldZhTradToSimp(prov);
    }
  }
  const head = loc.split(/[\s,/，]+/u, 1)[0]?.trim() ?? '';
  return foldZhTradToSimp(head).replace(/(?:省|市|自治区|特别行政区)$/u, '').slice(0, 8) || '未标行政区';
}

function normalizePartitionMajor(rawPart: string, isHistorical: boolean): { partition: string; subPartition: string } {
  const clean = foldZhTradToSimp(rawPart || '').trim();
  if (isHistorical) {
    if (/上古/u.test(clean)) return { partition: '上古汉语', subPartition: '' };
    if (/广韵|切韵|中古/u.test(clean)) return { partition: '中古广韵', subPartition: '' };
    if (/唐|宋|韵图/u.test(clean)) return { partition: '唐宋音系', subPartition: '' };
    return { partition: '元明近代', subPartition: '' };
  }
  if (!clean) return { partition: '其他方言', subPartition: '' };
  const segs = clean.split(/[－\-—]/u).map((s) => s.trim()).filter(Boolean);
  const major = segs[0] || '其他方言';
  const sub = segs[1] || '';
  return { partition: major, subPartition: sub };
}

function buildMcpItemsFromInfoRows(
  colNames: readonly string[],
  rows: ReadonlyArray<{ rowid: bigint; cols: readonly unknown[] }>,
): McpIndexedItem[] {
  // Record layout in `info_content`: col[0] is INTEGER PRIMARY KEY (null in SQLite record), col[1..] map to colNames[0..]
  const colIdx = new Map<string, number>();
  colNames.forEach((name, i) => {
    colIdx.set(name, i + 1);
  });
  const getStr = (cols: readonly unknown[], ...names: string[]): string => {
    for (const n of names) {
      const idx = colIdx.get(n);
      if (idx !== undefined && cols[idx] != null) return String(cols[idx]).trim();
    }
    return '';
  };

  const items: McpIndexedItem[] = [];
  for (const row of rows) {
    const cols = row.cols;
    const fullName = getStr(cols, '語言', '语言');
    const shortName = getStr(cols, '簡稱', '简称') || fullName;
    const langKey = shortName || fullName;
    if (!langKey || SKIP_INFO_KEYS.has(langKey) || SKIP_INFO_KEYS.has(fullName)) continue;

    const yindianPart = getStr(cols, '音典分區', '音典分区');
    const atlasPart = getStr(cols, '地圖集二分區', '地图集二分区');
    const partText = `${yindianPart} ${atlasPart}`;
    const rawProv = getStr(cols, '省');
    const city = getStr(cols, '市');
    const county = getStr(cols, '縣', '县');
    const town = getStr(cols, '鎮', '镇');
    const rawLoc = getStr(cols, '地點', '地点') || [rawProv, city, county, town].filter(Boolean).join(' ');
    const islandRaw = getStr(cols, '方言島', '方言岛');
    const isIsland = Boolean(islandRaw && islandRaw !== '0' && islandRaw.toLowerCase() !== 'false');
    const wordCount = safeInt(getStr(cols, '字數', '字数'));
    const tonesMap = parseMcpTonesJson(getStr(cols, '聲調', '声调'));
    const sourceBook = stripHtml(getStr(cols, '字表來源', '字表来源'));
    const reference = stripHtml(getStr(cols, '參考文獻', '参考文献'));
    const mapLevel = safeInt(getStr(cols, '地圖級別', '地图级别'));
    const adminLevel = getStr(cols, '行政區級別', '行政区级别');

    // Match engine/mcpdict_bridge.py 1:1 — do not treat the map grey-dot column `歷史音` (`#4D4D4D`)
    // as a reconstruction flag, otherwise toneless Qing/Ming dialect books get fabricated MC tones
    // and non-IPA/foreign tables bypass `isNonIpaMeta`.
    const coreMeta = `${fullName} ${shortName} ${yindianPart} ${atlasPart}`;
    const isHistKey = STANDALONE_HISTORICAL_KEYS.has(shortName) || STANDALONE_HISTORICAL_KEYS.has(fullName);
    const isHistorical =
      (isHistKey || HISTORICAL_INFO_RE.test(coreMeta)) && !/民語|民族語/u.test(partText);

    const isExemptIpa = IPA_EXEMPT_NAME_RE.test(`${fullName} ${shortName}`);
    let isNonIpaMeta = false;
    if (isHistorical) {
      isNonIpaMeta = false;
    } else if (NON_IPA_INFO_RE.test(coreMeta)) {
      isNonIpaMeta = true;
    } else if (NON_SINITIC_OR_ORTHO_PART_RE.test(coreMeta) && !isExemptIpa) {
      isNonIpaMeta = true;
    }
    if (isNonIpaMeta) continue;

    const province = isHistorical ? '历史音' : extractProvince(rawProv, rawLoc);
    const toneSummary = Object.entries(tonesMap)
      .filter(([, [v]]) => Boolean(v))
      .slice(0, 8)
      .map(([k, [v]]) => `${k}:${v}`)
      .join(', ');

    if (shortName === '廣韻' || shortName === 'GY' || fullName === '廣韻') {
      for (const [slotIdx, vName, vShort, dupId, dupKind] of GY_PACKED_SLOTS) {
        items.push({
          langKey: `廣韻::${slotIdx}`,
          sourceColumn: shortName,
          packedKind: 'gy',
          packedSlot: slotIdx,
          historicalKind: '',
          name: vName,
          shortName: vShort,
          location: rawLoc,
          province: '历史音',
          atlasPartition: atlasPart || '歷史音－中古廣韻',
          partition: yindianPart || '歷史音－中古廣韻',
          wordCount,
          mapLevel,
          adminLevel,
          isIsland: false,
          origIdx: items.length,
          tonesMap,
          toneSummary: '平:33, 上:35, 去:51, 入:3',
          sourceBook,
          reference,
          isNonIpaMeta: false,
          isHistorical: true,
          isMicro: false,
          isTonelessMeta: false,
          synthTier: 'ipa_ready',
          probeReason: '',
          isToneless: false,
          duplicateBuiltinId: dupId,
          duplicateKind: dupKind,
          nameFold: foldZhTradToSimp(vName).toLowerCase(),
          shortFold: foldZhTradToSimp(vShort).toLowerCase(),
          hayFold: foldZhTradToSimp(`${vName} ${vShort} 廣韻`).toLowerCase(),
        });
      }
      continue;
    }

    if (shortName === '中唐' || shortName === 'ZT' || fullName === '中唐') {
      const ztTones = fillHistoricalEmptyTones(tonesMap, 'mc');
      for (const [slotIdx, vName, vShort, dupId, dupKind] of ZT_PACKED_SLOTS) {
        items.push({
          langKey: `中唐::${slotIdx}`,
          sourceColumn: shortName,
          packedKind: 'zt',
          packedSlot: slotIdx,
          historicalKind: '',
          name: vName,
          shortName: vShort,
          location: rawLoc,
          province: '历史音',
          atlasPartition: atlasPart || '歷史音－唐宋音系',
          partition: yindianPart || '歷史音－中唐韻圖',
          wordCount,
          mapLevel,
          adminLevel,
          isIsland: false,
          origIdx: items.length,
          tonesMap: ztTones,
          toneSummary,
          sourceBook,
          reference,
          isNonIpaMeta: false,
          isHistorical: true,
          isMicro: false,
          isTonelessMeta: false,
          synthTier: 'ipa_ready',
          probeReason: '',
          isToneless: false,
          duplicateBuiltinId: dupId,
          duplicateKind: dupKind,
          nameFold: foldZhTradToSimp(vName).toLowerCase(),
          shortFold: foldZhTradToSimp(vShort).toLowerCase(),
          hayFold: foldZhTradToSimp(`${vName} ${vShort} 中唐`).toLowerCase(),
        });
      }
      continue;
    }

    if (shortName === '中原音韻' || shortName === 'ZYYY' || fullName === '中原音韻') {
      const zyTones = fillHistoricalEmptyTones(tonesMap, 'zyyy');
      for (const [slotIdx, vName, vShort, dupId, dupKind] of ZYYY_PACKED_SLOTS) {
        items.push({
          langKey: `中原音韻::${slotIdx}`,
          sourceColumn: shortName,
          packedKind: 'zyyy',
          packedSlot: slotIdx,
          historicalKind: '',
          name: vName,
          shortName: vShort,
          location: rawLoc,
          province: '历史音',
          atlasPartition: atlasPart || '歷史音－近代官話',
          partition: yindianPart || '歷史音－中原音韻',
          wordCount,
          mapLevel,
          adminLevel,
          isIsland: false,
          origIdx: items.length,
          tonesMap: zyTones,
          toneSummary,
          sourceBook,
          reference,
          isNonIpaMeta: false,
          isHistorical: true,
          isMicro: false,
          isTonelessMeta: false,
          synthTier: 'ipa_ready',
          probeReason: '',
          isToneless: false,
          duplicateBuiltinId: dupId,
          duplicateKind: dupKind,
          nameFold: foldZhTradToSimp(vName).toLowerCase(),
          shortFold: foldZhTradToSimp(vShort).toLowerCase(),
          hayFold: foldZhTradToSimp(`${vName} ${vShort} 中原音韻`).toLowerCase(),
        });
      }
      continue;
    }

    let historicalKind: '' | 'baisha' | 'old_chinese' = '';
    const hTest = `${fullName} ${shortName} ${yindianPart}`;
    if (/白[－\-—]?沙上古|^BA$/u.test(hTest)) {
      historicalKind = 'baisha';
    } else if (/鄭張上古|郑张上古|^SG$/u.test(hTest) || (isHistorical && /上古/u.test(hTest))) {
      historicalKind = 'old_chinese';
    }

    let effTones: McpTonesMap = tonesMap;
    if (isHistorical && !historicalKind && Object.keys(tonesMap).length > 0) {
      if (Object.values(tonesMap).some(([v]) => !v)) {
        effTones = fillHistoricalEmptyTones(tonesMap, 'mc');
      }
    }

    const isTonelessMeta =
      !isHistorical && Object.keys(effTones).length > 0 && !Object.values(effTones).some(([v]) => Boolean(v));

    const displayFullName = fullName || shortName;
    let duplicateBuiltinId = '';
    let duplicateKind: '' | 'exact' | 'upgrade' | 'complementary' = '';
    if (isHistorical) {
      const histHay = `${displayFullName} ${shortName}`;
      for (const [pat, bId, dKind] of BUILTIN_HISTORICAL_DUPLICATE_RULES) {
        if (pat.test(histHay)) {
          duplicateBuiltinId = bId;
          duplicateKind = dKind;
          break;
        }
      }
    }

    items.push({
      langKey: shortName,
      sourceColumn: shortName,
      packedKind: '',
      packedSlot: 0,
      historicalKind,
      name: displayFullName,
      shortName,
      location: rawLoc,
      province,
      atlasPartition: atlasPart,
      partition: yindianPart || atlasPart || (isHistorical ? '歷史音' : ''),
      wordCount,
      mapLevel,
      adminLevel,
      isIsland,
      origIdx: items.length,
      tonesMap: effTones,
      toneSummary,
      sourceBook,
      reference,
      isNonIpaMeta: false,
      isHistorical,
      isMicro: wordCount > 0 && wordCount < 500,
      isTonelessMeta,
      synthTier: 'ipa_ready',
      probeReason: '',
      isToneless: isTonelessMeta,
      duplicateBuiltinId,
      duplicateKind,
      nameFold: foldZhTradToSimp(displayFullName).toLowerCase(),
      shortFold: foldZhTradToSimp(shortName).toLowerCase(),
      hayFold: foldZhTradToSimp(`${displayFullName} ${shortName} ${rawLoc} ${partText}`).toLowerCase(),
    });
  }

  return items;
}

/* ============================================================================
 * Main LexiconHub Class
 * ============================================================================ */

export interface LocalMcpDictState {
  readonly loaded: boolean;
  readonly fileName: string;
  readonly sourceKind: 'db' | 'apk' | '';
  readonly totalVarieties: number;
  readonly cachedInOpfs: boolean;
}

export class LexiconHub {
  readonly appAssetsBase: string;
  private readonly historicalLexicons = new Map<HistoricalChineseSchemeId, HistoricalChineseLexicon>();
  private readonly dialectLexicons = new Map<SiniticDialectId, SiniticDialectLexicon>();
  private cantoneseLexicon: CantoneseLexicon | null = null;
  private beidaPoints: BeidaPointLexicon[] | null = null;
  private tradToVariants: ReadonlyMap<string, readonly string[]> | null = null;
  private simpToTrad: Map<string, string[]> | null = null;
  private builtinReadyPromise: Promise<void> | null = null;

  private mcpReader: Sqlite3Fts5Reader | null = null;
  private mcpItems: McpIndexedItem[] = [];
  private mcpState: LocalMcpDictState = {
    loaded: false,
    fileName: '',
    sourceKind: '',
    totalVarieties: 0,
    cachedInOpfs: false,
  };
  private readonly mcpCharCache = new Map<string, McpDictContentRow[]>();
  private lang: LisaoLabLang;

  constructor(appAssetsBase = '/voxfigura/app/', lang?: LisaoLabLang) {
    this.appAssetsBase = appAssetsBase.replace(/\/?$/, '/');
    this.lang = lang ? normalizeLabLang(lang) : getActiveLabLang();
  }

  setLang(lang: string): void {
    this.lang = normalizeLabLang(lang);
  }

  getLang(): LisaoLabLang {
    return this.lang;
  }

  getMcpDictState(): LocalMcpDictState {
    return this.mcpState;
  }

  /** Preload all ~44 built-in open-source historical & dialect lexicons from same-origin `/voxfigura/app/`. */
  async ensureBuiltinLoaded(onProgress?: (msg: string) => void): Promise<void> {
    if (this.builtinReadyPromise) return this.builtinReadyPromise;
    this.builtinReadyPromise = (async () => {
      const mcBase = `${this.appAssetsBase}vocal-tract/assets/mc-qieyun-v1/`;
      const diaBase = this.appAssetsBase;
      const yueBase = `${this.appAssetsBase}vocal-tract/assets/yue-jyutping-v1/`;

      onProgress?.(labT('hubLoadHist', undefined, this.lang));
      const [tradMap, ...histResults] = await Promise.all([
        loadTraditionalToVariantsMap(mcBase),
        ...HISTORICAL_CHINESE_SCHEMES.map((s) =>
          loadHistoricalChineseDictionary(s.id, mcBase).then((lex) => [s.id, lex] as const),
        ),
      ]);
      this.tradToVariants = tradMap;
      // Build reverse map (simplified -> traditional) for comprehensive APK lookup
      const rev = new Map<string, Set<string>>();
      for (const [trad, variants] of tradMap.entries()) {
        for (const v of variants) {
          let s = rev.get(v);
          if (!s) {
            s = new Set();
            rev.set(v, s);
          }
          s.add(trad);
        }
      }
      this.simpToTrad = new Map(Array.from(rev.entries(), ([k, v]) => [k, Array.from(v)]));

      for (const [id, lex] of histResults) {
        this.historicalLexicons.set(id, lex);
      }

      onProgress?.(labT('hubLoadDialects', undefined, this.lang));
      const [yueCharsTxt, yueWordsTxt, beidaTxt, ...diaResults] = await Promise.all([
        fetchGzipText(`${yueBase}chars.tsv.gz`, 'public/vocal-tract/assets/yue-jyutping-v1/chars.tsv.gz'),
        fetchGzipText(`${yueBase}words.tsv.gz`, 'public/vocal-tract/assets/yue-jyutping-v1/words.tsv.gz'),
        fetchGzipText(
          `${this.appAssetsBase}vocal-tract/assets/sinitic-dialects-v1/beida-18.tsv.gz`,
          'public/vocal-tract/assets/sinitic-dialects-v1/beida-18.tsv.gz',
        ),
        ...BUILTIN_DIALECT_PRESENTATIONS.map((p) =>
          loadSiniticDialectDictionary(p.id, diaBase).then((lex) => [p.id, lex] as const),
        ),
      ]);
      this.cantoneseLexicon = {
        chars: parseTsvSpaceMap(yueCharsTxt),
        words: parseTsvSpaceMap(yueWordsTxt),
      };
      this.beidaPoints = parseBeida18Points(beidaTxt);
      for (const [id, lex] of diaResults) {
        this.dialectLexicons.set(id, lex);
      }
    })().catch((err) => {
      this.builtinReadyPromise = null;
      throw err;
    });
    return this.builtinReadyPromise;
  }

  /** Attach an already-opened `Sqlite3Fts5Reader` (useful for Node Vitest tests and Worker bridges). */
  async attachMcpDictReader(
    reader: Sqlite3Fts5Reader,
    meta: { fileName: string; sourceKind: 'db' | 'apk'; cachedInOpfs?: boolean },
  ): Promise<LocalMcpDictState> {
    if (this.mcpReader) {
      await this.mcpReader.close().catch(() => {});
    }
    const rawInfo = await reader.readAllInfoRows();
    const items = buildMcpItemsFromInfoRows(reader.getInfoColumnNames(), rawInfo);
    this.mcpReader = reader;
    this.mcpItems = items;
    this.mcpCharCache.clear();
    this.mcpState = {
      loaded: true,
      fileName: meta.fileName,
      sourceKind: meta.sourceKind,
      totalVarieties: items.length,
      cachedInOpfs: Boolean(meta.cachedInOpfs),
    };
    return this.mcpState;
  }

  /** Open a user-dropped `.apk` or `.db` file 100% locally in the browser (zero upload). */
  async loadLocalMcpDictFile(
    file: File,
    onProgress?: (p: OpenLocalMcpDictProgress) => void,
  ): Promise<LocalMcpDictState> {
    const opened = await openLocalMcpDictFile(file, onProgress);
    return this.attachMcpDictReader(opened.reader, {
      fileName: file.name,
      sourceKind: opened.sourceKind,
      cachedInOpfs: opened.cachedInOpfs,
    });
  }

  async unloadLocalMcpDict(): Promise<void> {
    if (this.mcpReader) {
      await this.mcpReader.close().catch(() => {});
      this.mcpReader = null;
    }
    this.mcpItems = [];
    this.mcpCharCache.clear();
    this.mcpState = {
      loaded: false,
      fileName: '',
      sourceKind: '',
      totalVarieties: 0,
      cachedInOpfs: false,
    };
  }

  private getCharSearchVariants(ch: string): string[] {
    const out: string[] = [ch];
    const seen = new Set<string>([ch]);
    const push = (v: string) => {
      if (v && !seen.has(v)) {
        seen.add(v);
        out.push(v);
      }
    };
    for (const alt of zhScriptFallbackChars(ch)) push(alt);
    if (this.tradToVariants) {
      for (const alt of this.tradToVariants.get(ch) ?? []) push(alt);
    }
    if (this.simpToTrad) {
      for (const alt of this.simpToTrad.get(ch) ?? []) push(alt);
    }
    return out;
  }

  private async lookupMcpCharCached(ch: string): Promise<McpDictContentRow[]> {
    const cached = this.mcpCharCache.get(ch);
    if (cached) return cached;
    if (!this.mcpReader) return [];
    const rows = await this.mcpReader.lookupExactWordRows(ch);
    this.mcpCharCache.set(ch, rows);
    if (this.mcpCharCache.size > 256) {
      const oldest = this.mcpCharCache.keys().next().value;
      if (oldest !== undefined) this.mcpCharCache.delete(oldest);
    }
    return rows;
  }

  /**
   * Screen ALL built-in open-source varieties (+ local offline BYOD MCPDict if loaded)
   * against the user's custom sentence, enforcing zero-missing-char, zero-missing-tone,
   * and zero-non-pulmonic standards.
   */
  async screenSentence(
    rawInput: string,
    onProgress?: (msg: string) => void,
  ): Promise<ScreeningSummary> {
    const t0 = performance.now();
    await this.ensureBuiltinLoaded(onProgress);

    const sentence = parseCustomSentence(rawInput);
    if (!sentence.hanChars.length) {
      return {
        sentence,
        items: [],
        historicalCount: 0,
        dialectCount: 0,
        builtinCount: 0,
        mcpdictCount: 0,
        excludedMissingCharOrTone: 0,
        excludedNonPulmonic: 0,
        mcpdictLoaded: this.mcpState.loaded,
        elapsedMs: Math.round(performance.now() - t0),
      };
    }

    const hanRun = sentence.hanChars.join('');
    const results: CustomVarietyMatch[] = [];
    let excludedMissing = 0;
    let excludedNonPulm = 0;

    interface RawSyllableCandidateInput {
      readonly ipa: string;
      readonly displayIpa?: string;
      readonly raw?: string;
      readonly note?: string;
      readonly variantTag?: string;
    }

    const tryBuildMatch = (
      base: Omit<CustomVarietyMatch, 'syllables' | 'previewIpa'>,
      perCharCandidates: readonly (readonly RawSyllableCandidateInput[])[],
      langContextHint = '',
    ): CustomVarietyMatch | null => {
      if (perCharCandidates.length !== sentence.hanChars.length) {
        excludedMissing++;
        return null;
      }
      const langNameOrPartition = `${base.title} ${base.subtitle} ${base.partition} ${base.subPartition} ${langContextHint}`;
      const syls: ScreenedSyllableReading[] = [];
      for (let i = 0; i < sentence.hanChars.length; i++) {
        const rawList = perCharCandidates[i] ?? [];
        const validCandidates: ScreenedSyllableCandidate[] = [];
        const seenSynthIpa = new Set<string>();
        let hadNonPulmonic = false;
        let primaryRawIpa = '';
        let primaryFixed = false;

        for (const cand of rawList) {
          const rawSynthIpa = (cand.ipa ?? '').trim();
          if (!rawSynthIpa) continue;
          const rawDisplayIpa = (cand.displayIpa ?? rawSynthIpa).trim() || rawSynthIpa;
          const { displayIpa, synthIpa, fixed } = normalizeModernRetroflexR(
            rawDisplayIpa,
            rawSynthIpa,
            base.kind === 'historical',
            langNameOrPartition,
          );
          const toneLevels = extractChaoDigits(synthIpa);
          if (!base.isNaturalIntonation && !toneLevels) {
            continue;
          }
          if (containsNonPulmonic(displayIpa) || containsNonPulmonic(synthIpa)) {
            hadNonPulmonic = true;
            continue;
          }
          if (seenSynthIpa.has(synthIpa)) continue;
          seenSynthIpa.add(synthIpa);
          if (validCandidates.length === 0) {
            primaryRawIpa = rawSynthIpa;
            primaryFixed = fixed;
          }
          const note = cand.note?.trim();
          const variantTag = cand.variantTag?.trim();
          validCandidates.push({
            displayIpa,
            synthIpa,
            ipa: synthIpa,
            raw: (cand.raw ?? rawSynthIpa).trim(),
            toneLevels,
            ...(note ? { note } : {}),
            ...(variantTag ? { variantTag } : {}),
          });
        }

        if (validCandidates.length === 0) {
          if (hadNonPulmonic) excludedNonPulm++;
          else excludedMissing++;
          return null;
        }
        const primary = validCandidates[0];
        syls.push({
          char: sentence.hanChars[i],
          displayIpa: primary.displayIpa ?? primary.ipa,
          rawIpa: primaryRawIpa,
          synthIpa: primary.synthIpa ?? primary.ipa,
          toneLevels: primary.toneLevels,
          retroflexFixed: primaryFixed,
          candidates: validCandidates,
        });
      }
      const previewIpa = syls
        .slice(0, 6)
        .map((s) => s.displayIpa)
        .join(' ');
      return { ...base, syllables: syls, previewIpa };
    };

    // 1. Built-in 20 Historical Chinese Schemes
    for (const meta of HISTORICAL_CHINESE_SCHEMES) {
      const lex = this.historicalLexicons.get(meta.id);
      if (!lex) continue;
      const pres = BUILTIN_HIST_PRESENTATION[meta.id];
      const choices = lookupHistoricalChineseHanRun(hanRun, lex);
      const perCharCandidates: RawSyllableCandidateInput[][] = choices.map((arr, idx) => {
        if (!arr.length) return [];
        const details = lookupHistoricalCharDetails(sentence.hanChars[idx], lex);
        const noteByIpa = new Map<string, string>();
        for (const d of details) {
          if (noteByIpa.has(d.ipa)) continue;
          const parts: string[] = [];
          if (d.meta?.desc) parts.push(d.meta.desc);
          if (d.meta?.fanqie) {
            parts.push(d.meta.fanqie.endsWith('切') ? d.meta.fanqie : `${d.meta.fanqie}切`);
          }
          if (d.extraNote) parts.push(d.extraNote);
          if (parts.length) noteByIpa.set(d.ipa, parts.join(' · '));
        }
        return arr.map((ipa) => ({
          ipa,
          raw: ipa,
          note: noteByIpa.get(ipa),
        }));
      });
      const built = tryBuildMatch(
        {
          id: `builtin_hist_${meta.id}`,
          source: 'builtin',
          kind: 'historical',
          title: pres.title,
          seal: pres.seal,
          subtitle: pres.subtitle,
          category: pres.category,
          partition: pres.partition,
          subPartition: '',
          province: '历史音',
          regionTag: `${pres.partition} · ${pres.seal}`,
          isIsland: false,
          isNaturalIntonation: pres.isNaturalIntonation,
          toneNote: pres.toneNote,
          footnoteText: localizeLabFootnote('builtin', this.lang),
          wordCount: lex.chars.size,
          sortOrder: pres.sortOrder,
        },
        perCharCandidates,
      );
      if (built) results.push(built);
    }

    // 2. Built-in Standard Mandarin (Beijing narrow IPA)
    {
      const draftTokens = convertText(hanRun, 'Standard Chinese (Beijing)严');
      const perCharCandidates: RawSyllableCandidateInput[][] = [];
      for (const tok of draftTokens) {
        if (tok.kind !== 'mapped') continue;
        const allVars = variantsFor(tok, 'Standard Chinese (Beijing)严', true);
        const orderedVars =
          allVars.length > 0
            ? [
                ...allVars.filter((v) => v.index === tok.selectedVariant),
                ...allVars.filter((v) => v.index !== tok.selectedVariant),
              ]
            : [];
        const cands: RawSyllableCandidateInput[] = [];
        for (const v of orderedVars) {
          const baseVal = (v.value || '').trim();
          if (!baseVal || baseVal === '?') continue;
          const hasTone = Boolean(extractChaoDigits(baseVal));
          const chao = hasTone ? '' : (MANDARIN_TONE_CHAO[v.tone] ?? '˥˥');
          const pyLabel = addToneMark(v.pinyin.replace(/v/gu, 'ü'), v.tone);
          cands.push({
            ipa: baseVal + chao,
            raw: baseVal + chao,
            note: pyLabel || undefined,
          });
        }
        perCharCandidates.push(cands);
      }
      if (perCharCandidates.length === sentence.hanChars.length) {
        const built = tryBuildMatch(
          {
            id: 'builtin_dia_mandarin',
            source: 'builtin',
            kind: 'dialect',
            title: '普通话标准音',
            seal: '北京严式',
            subtitle: '北京官话 · 普通话标准音',
            category: '官话 · 北京官话',
            partition: '北京官话',
            subPartition: '京承片',
            province: '北京',
            regionTag: '北京官话 · 普通话标准音',
            isIsland: false,
            isNaturalIntonation: false,
            toneNote: '',
            footnoteText: localizeLabFootnote('builtin', this.lang),
            wordCount: 20902,
            sortOrder: 100,
          },
          perCharCandidates,
        );
        if (built) results.push(built);
      }
    }

    // 3. Built-in Hong Kong Cantonese (32,694 chars)
    if (this.cantoneseLexicon) {
      const jpPerChar = lookupCantoneseHanRun(hanRun, this.cantoneseLexicon);
      const perCharCandidates: RawSyllableCandidateInput[][] = jpPerChar.map((jps) => {
        const cands: RawSyllableCandidateInput[] = [];
        for (const jp of jps) {
          const ipa = jyutpingToNarrowIpa(jp, true);
          if (ipa && extractChaoDigits(ipa)) {
            cands.push({ ipa, raw: jp, note: jp });
          }
        }
        return cands;
      });
      const built = tryBuildMatch(
        {
          id: 'builtin_dia_yue_hk',
          source: 'builtin',
          kind: 'dialect',
          title: '广州粤语',
          seal: '粤拼窄式',
          subtitle: '粤语 · 广州香港粤语',
          category: '粤语 · 广府片',
          partition: '粤语',
          subPartition: '广府片',
          province: '广东',
          regionTag: '粤语 · 广府片',
          isIsland: false,
          isNaturalIntonation: false,
          toneNote: '',
          footnoteText: localizeLabFootnote('builtin', this.lang),
          wordCount: this.cantoneseLexicon.chars.size,
          sortOrder: 105,
        },
        perCharCandidates,
      );
      if (built) results.push(built);
    }

    // 4. Built-in 4 Full Sinitic Dialects (Chengdu, Shanghai, Meihui Hakka, Taiwan Minnan)
    for (const pres of BUILTIN_DIALECT_PRESENTATIONS) {
      const lex = this.dialectLexicons.get(pres.id);
      if (!lex) continue;
      const perChar = lookupSiniticDialectHanRun(hanRun, lex);
      const perCharCandidates: RawSyllableCandidateInput[][] = perChar.map((arr) =>
        arr.map((ipa) => ({ ipa, raw: ipa })),
      );
      const built = tryBuildMatch(
        {
          id: `builtin_dia_${pres.id}`,
          source: 'builtin',
          kind: 'dialect',
          title: pres.title,
          seal: pres.seal,
          subtitle: pres.subtitle,
          category: `方言 · ${pres.partition}`,
          partition: pres.partition,
          subPartition: pres.subPartition,
          province: pres.province,
          regionTag: pres.regionTag,
          isIsland: false,
          isNaturalIntonation: false,
          toneNote: '',
          footnoteText: localizeLabFootnote('builtin', this.lang),
          wordCount: lex.chars.size,
          sortOrder: pres.sortOrder,
        },
        perCharCandidates,
      );
      if (built) results.push(built);
    }

    // 5. Built-in 18 Peking University Classic Dialect Points (when all chars/words are in its 905-word lexicon)
    if (this.beidaPoints) {
      for (let pi = 0; pi < this.beidaPoints.length; pi++) {
        const pt = this.beidaPoints[pi];
        const perCharCandidates: RawSyllableCandidateInput[][] = Array.from(
          { length: sentence.hanChars.length },
          () => [],
        );
        const lookupSingleChar = (ch: string): string[] => {
          const direct = pt.chars.get(ch);
          if (direct?.length) return direct;
          for (const alt of this.getCharSearchVariants(ch)) {
            const a = pt.chars.get(alt);
            if (a?.length) return a;
          }
          return [];
        };
        // Greedy word match then single-char lookup (with script fallback)
        let i = 0;
        while (i < sentence.hanChars.length) {
          let matched = 0;
          for (let len = Math.min(pt.maxWordLen, sentence.hanChars.length - i); len >= 2; len--) {
            const sub = sentence.hanChars.slice(i, i + len).join('');
            const hit = pt.words.get(sub);
            if (hit && hit.length === len) {
              for (let k = 0; k < len; k++) {
                const combined = [...(hit[k] ?? []), ...lookupSingleChar(sentence.hanChars[i + k])];
                perCharCandidates[i + k] = combined.map((ipa) => ({ ipa, raw: ipa }));
              }
              matched = len;
              break;
            }
          }
          if (matched > 0) {
            i += matched;
          } else {
            const cHit = lookupSingleChar(sentence.hanChars[i]);
            perCharCandidates[i] = cHit.map((ipa) => ({ ipa, raw: ipa }));
            i += 1;
          }
        }
        const meta = BEIDA_POINT_META[pt.pointKey] ?? {
          partition: '北大十八点',
          province: '其他',
          title: `${pt.displayCity}话`,
        };
        const built = tryBuildMatch(
          {
            id: `builtin_beida_${pi}`,
            source: 'builtin',
            kind: 'dialect',
            title: meta.title,
            seal: '北大1964',
            subtitle: `${meta.partition} · ${pt.displayCity}（北大词汇）`,
            category: `方言 · ${meta.partition}`,
            partition: meta.partition,
            subPartition: '北大词汇',
            province: meta.province,
            regionTag: `${meta.partition} · ${pt.displayCity}`,
            isIsland: false,
            isNaturalIntonation: false,
            toneNote: '',
            footnoteText: localizeLabFootnote('builtin', this.lang),
            wordCount: pt.chars.size,
            sortOrder: 160 + pi,
          },
          perCharCandidates,
        );
        if (built) results.push(built);
      }
    }

    // 6. Local Offline BYOD MCPDict `.apk` / `.db` (100% browser-local FTS5 lookup!)
    let mcpAdded = 0;
    if (this.mcpReader && this.mcpItems.length > 0) {
      onProgress?.(labT('hubScreenMcp', { count: this.mcpItems.length }, this.lang));
      // Gather all unique characters and their script variants to fetch via FTS5
      const perPosVariants: string[][] = sentence.hanChars.map((ch) => this.getCharSearchVariants(ch));
      const uniqueQueryChars = new Set<string>();
      for (const vars of perPosVariants) {
        for (const v of vars) uniqueQueryChars.add(v);
      }

      // Query FTS5 per unique character (each takes ~10-25 ms!)
      const charRowsByWord = new Map<string, McpDictContentRow[]>();
      for (const qch of uniqueQueryChars) {
        charRowsByWord.set(qch, await this.lookupMcpCharCached(qch));
      }

      // Build `sourceColumn -> Map<charPos, Array<{ reading, note }>>` in variant priority order
      interface RawCellWithNote {
        readonly reading: string;
        readonly note: string;
      }
      const bySourceCol = new Map<string, Map<number, RawCellWithNote[]>>();
      for (let pos = 0; pos < sentence.hanChars.length; pos++) {
        const variants = perPosVariants[pos];
        for (let vi = 0; vi < variants.length; vi++) {
          const rows = charRowsByWord.get(variants[vi]) ?? [];
          for (const r of rows) {
            let charMap = bySourceCol.get(r.lang);
            if (!charMap) {
              charMap = new Map();
              bySourceCol.set(r.lang, charMap);
            }
            let list = charMap.get(pos);
            if (!list) {
              list = [];
              charMap.set(pos, list);
            }
            const cleanNote = stripHtml(r.note);
            if (!list.some((x) => x.reading === r.reading && x.note === cleanNote)) {
              list.push({ reading: r.reading, note: cleanNote });
            }
          }
        }
      }

      // Deduplicate against exact/upgraded built-in matches if APK supplies a richer duplicate
      const builtinExactReplaced = new Set<string>();
      const mcpMatches: CustomVarietyMatch[] = [];

      for (const item of this.mcpItems) {
        if (item.isTonelessMeta && !item.isHistorical) {
          excludedMissing++;
          continue;
        }
        const charMap = bySourceCol.get(item.sourceColumn);
        if (!charMap || charMap.size < sentence.hanChars.length) {
          excludedMissing++;
          continue;
        }

        const isOc = item.historicalKind === 'baisha' || item.historicalKind === 'old_chinese';
        // MCPDict 《蒙古字韻》 records explicit historical 4-tone classes (平/上/去/入) mapped
        // to Chao tone letters by normalizeMcpDictItemCell, just like Tang/Song rime books.
        const isNat = isOc;
        const perCharCandidates: RawSyllableCandidateInput[][] = [];
        const probeSamples: string[] = [];
        let missingAnyChar = false;

        for (let i = 0; i < sentence.hanChars.length; i++) {
          const cells = charMap.get(i) ?? [];
          const cands: RawSyllableCandidateInput[] = [];
          let firstQualifyingRawCell = '';
          for (const cell of cells) {
            const norms = normalizeMcpDictItemCell(item, cell.reading);
            if (!norms.length) continue;
            for (const rd of norms) {
              const hasTone = Boolean(extractChaoDigits(rd.ipa));
              if (!isNat && !hasTone) continue;
              if (!firstQualifyingRawCell) firstQualifyingRawCell = cell.reading;
              const mergedNote =
                cell.note && rd.note
                  ? rd.note.includes(cell.note)
                    ? rd.note
                    : `${cell.note}；${rd.note}`
                  : cell.note || rd.note;
              cands.push({
                ipa: rd.ipa,
                displayIpa: rd.displayIpa || rd.ipa,
                raw: rd.raw,
                note: mergedNote || undefined,
                variantTag: rd.variantTag || undefined,
              });
            }
          }
          if (!cands.length) {
            missingAnyChar = true;
            break;
          }
          perCharCandidates.push(cands);
          probeSamples.push(firstQualifyingRawCell || cells[0]?.reading || '');
        }
        if (missingAnyChar) {
          excludedMissing++;
          continue;
        }

        // Quick IPA quality guard (skip pure romanization/orthography tables like Jyutping/Tailo).
        // Ignore small-sample tone-key ratio jitter (< 30 cells) when all syllables already resolved
        // valid Chao tones (0 of 3,485 dialects in full DB fail 120-sample tone-key checks).
        const probe = probeMcpDialectSamples(item, probeSamples);
        if (
          probe.synthTier !== 'ipa_ready' &&
          !(probeSamples.length < 30 && probe.probeReason.includes('匹配度低于'))
        ) {
          excludedMissing++;
          continue;
        }

        const { partition, subPartition } = normalizePartitionMajor(item.partition || item.atlasPartition, item.isHistorical);
        const simpName = foldZhTradToSimp(item.name);
        const simpShort = foldZhTradToSimp(item.shortName);
        let { title, seal } = makeCleanVerticalTitle(simpName, simpShort);
        let subtitle = item.isHistorical ? simpName : `${partition} · ${simpName}`;
        const mcpHistHay = `${simpName} ${simpShort}`;
        if (/pboc|nulll/iu.test(mcpHistHay)) {
          title = '知乎新派上古';
          seal = 'PBOC · Nulll';
          subtitle = '上古拟音 · 知乎新派（PBOC / Nulll）';
        } else if (item.isHistorical && /盛唐|平水韵/u.test(mcpHistHay) && !/unt/iu.test(simpName)) {
          title = '盛唐平水韵';
          seal = 'unt';
          subtitle = '唐宋音系 · 盛唐平水韵拟音（unt）';
        } else if (item.isHistorical && /北宋|声音唱和/u.test(mcpHistHay) && !/unt/iu.test(simpName)) {
          title = '北宋唱和图';
          seal = 'unt';
          subtitle = '唐宋音系 · 北宋声音唱和图拟音（unt）';
        } else if (item.isHistorical && /蒙古字韵/u.test(mcpHistHay) && !/unt/iu.test(simpName)) {
          title = '蒙古字韵';
          seal = 'unt 2023';
          subtitle = '元明近代 · 元代蒙古字韵拟音（unt 2023）';
        } else if (item.isHistorical && /西儒耳目资/u.test(mcpHistHay)) {
          title = '西儒耳目资';
          seal = '金尼阁/unt';
          subtitle = '明清近代 · 西儒耳目资（金尼阁原著 / unt 拟音）';
        } else if (item.isHistorical && /老国音/u.test(mcpHistHay) && !/unt|baopaau|307587/iu.test(simpName)) {
          title = '民国老国音';
          seal = '1913 · unt';
          subtitle = '元明近代 · 民国老国音（1913–1926 · unt 标音 / baopaau）';
        } else if (item.isHistorical && /荆音韵汇|1792宜兴/u.test(mcpHistHay)) {
          title = '荆音韵汇';
          seal = '1792 · 黄河';
          subtitle = '清代吴语 · 1792《荆音韵汇》宜兴话（周仁原著 / 黄河拟音）';
        } else if (/训诂谐音/u.test(mcpHistHay)) {
          title = '训诂谐音';
          seal = 'DaiDzao';
          subtitle = '清末湘语 · 1882《训诂谐音》长沙读书音（星沙槐荫主人 / DaiDzao 录）';
        } else if (/天籁字汇/u.test(mcpHistHay)) {
          title = '天籁字汇';
          seal = '1890s · 杭之';
          subtitle = '清末湘语 · 1890s《天籁字汇》邵阳读书音（佚名原著 / 杭之录）';
        } else if (/类音字汇|1925盐城/u.test(mcpHistHay)) {
          title = '类音字汇';
          seal = '1925 · 徐宗斌';
          subtitle = '民国江淮 · 1925《类音字汇》盐城马沟话（徐宗斌原著 / osfans 录）';
        } else if (/1926.*嘉应|1926综合/u.test(mcpHistHay)) {
          title = '嘉应揭西话';
          seal = '1926 · 赖里';
          subtitle = '民国客语 · 1926《客法辞典》嘉应揭西话（赖里原著 / 到格拉夫კ 录）';
        }

        const built = tryBuildMatch(
          {
            id: `mcp_${item.isHistorical ? 'hist' : 'dia'}_${item.origIdx}`,
            source: 'mcpdict',
            kind: item.isHistorical ? 'historical' : 'dialect',
            title,
            seal,
            subtitle,
            category: item.isHistorical ? `拟音 · ${partition}` : `方言 · ${partition}`,
            partition,
            subPartition,
            province: item.isHistorical ? '历史音' : item.province,
            regionTag: item.isHistorical
              ? `${partition}${seal ? ` · ${seal}` : ''}`
              : `${partition} · ${item.province}${subPartition ? ` · ${subPartition}` : ''}`,
            isIsland: item.isIsland,
            isNaturalIntonation: isNat,
            toneNote: isOc
              ? '上古拟音无声调，所有上古拟音采用统一平缓自然语调演示'
              : item.isHistorical
                ? labT('hubToneHistorical', undefined, this.lang)
                : '',
            footnoteText: localizeLabFootnote('mcpdict', this.lang),
            wordCount: item.wordCount,
            sortOrder: item.isHistorical ? 50 + item.origIdx * 0.001 : 500 + item.origIdx * 0.001,
          },
          perCharCandidates,
          `${item.name} ${item.shortName} ${item.partition} ${item.atlasPartition}`,
        );
        if (built) {
          mcpMatches.push(built);
          mcpAdded++;
          if (item.duplicateBuiltinId && (item.duplicateKind === 'exact' || item.duplicateKind === 'upgrade')) {
            builtinExactReplaced.add(item.duplicateBuiltinId);
          }
        }
      }

      // Keep built-in items not identically duplicated by APK, then append APK matches
      const filteredBuiltin = results.filter((r) => {
        if (r.id.startsWith('builtin_hist_')) {
          const sid = r.id.slice('builtin_hist_'.length);
          if (builtinExactReplaced.has(`builtin:ltc-${sid}`)) return false;
        }
        return true;
      });
      results.length = 0;
      results.push(...filteredBuiltin, ...mcpMatches);
    }

    // Sort: Historical first (chronological), then Modern Dialects (partition + wordCount desc)
    const HIST_PART_ORDER: Readonly<Record<string, number>> = {
      上古汉语: 1,
      东汉汉语: 2,
      中古广韵: 3,
      唐宋音系: 4,
      元明近代: 5,
    };
    const DIA_PART_ORDER: Readonly<Record<string, number>> = {
      北京官话: 10,
      东北官话: 11,
      冀鲁官话: 12,
      胶辽官话: 13,
      中原官话: 14,
      兰银官话: 15,
      江淮官话: 16,
      西南官话: 17,
      官话: 18,
      晋语: 20,
      吴语: 21,
      徽语: 22,
      赣语: 23,
      湘语: 24,
      客家话: 25,
      粤语: 26,
      平话和土话: 27,
      乡话: 28,
      闽语: 29,
    };

    results.sort((a, b) => {
      if (a.kind !== b.kind) return a.kind === 'historical' ? -1 : 1;
      if (a.kind === 'historical') {
        const pa = HIST_PART_ORDER[a.partition] ?? 9;
        const pb = HIST_PART_ORDER[b.partition] ?? 9;
        if (pa !== pb) return pa - pb;
        return a.sortOrder - b.sortOrder;
      }
      const da = DIA_PART_ORDER[a.partition] ?? 50;
      const db = DIA_PART_ORDER[b.partition] ?? 50;
      if (da !== db) return da - db;
      if (a.source !== b.source) return a.source === 'builtin' ? -1 : 1;
      return b.wordCount - a.wordCount || a.sortOrder - b.sortOrder;
    });

    const historicalCount = results.filter((r) => r.kind === 'historical').length;
    const dialectCount = results.length - historicalCount;
    const builtinCount = results.filter((r) => r.source === 'builtin').length;

    return {
      sentence,
      items: results,
      historicalCount,
      dialectCount,
      builtinCount,
      mcpdictCount: mcpAdded,
      excludedMissingCharOrTone: excludedMissing,
      excludedNonPulmonic: excludedNonPulm,
      mcpdictLoaded: this.mcpState.loaded,
      elapsedMs: Math.round(performance.now() - t0),
    };
  }
}
