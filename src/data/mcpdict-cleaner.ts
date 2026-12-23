/**
 * Pure TypeScript 1:1 phonological cleaner, packed historical unpacker, and IPA prober
 * matching `engine/mcpdict_bridge.py` (`CLEANER_VERSION = 2`).
 * Used by both direct `osfans/MCPDict` repository per-dialect fetching (Web + Desktop)
 * and unit-tested cross-runtime parity.
 */
import type {
  McpDictDialectMeta,
  McpDictExportEntry,
  McpDictExportReading,
  McpDictExportResponse,
  McpDictReading,
} from './mcpdict-client';
import {
  MCPDICT_VARIANT_CODE_TO_TAG,
  extractReadingTagsFromNote,
} from './reading-layer-filter';

export const MCPDICT_CLEANER_VERSION = 4;

export const NON_IPA_INFO_RE =
  /漢字|字典|字書|康熙|說文|漢大|匯纂|集韻|反切|音韻地位|地位|倉頡|五筆|鄭碼|四角|筆畫|總筆畫|異體|檢字|兩分|山人|部件|拼音|羅馬字|注音|粵拼|台羅|教羅|白話字|平話字|假名|諺文|國語字|喃字|八思巴/u;

export const NON_SINITIC_OR_ORTHO_PART_RE =
  /域外|現代標準漢語|现代标准汉语|普通話|普通话|國語|国语|日語|日语|朝鮮|朝鲜|韓國|韩国|越南|吳音|漢音|唐音|慣用音|中世韓/u;

export const IPA_EXEMPT_NAME_RE = /\bIPA\b|國際音標|国际音标/iu;

export const HISTORICAL_INFO_RE =
  /歷史音|历史音|上古|中古|近代|切韻|切韵|廣韻|广韵|韻圖|韵图|韻書|韵书|中原音韻|中原音韵|中唐|盛唐|北宋|蒙古字韻|蒙古字韵|洪武正韻|老國音|老国音|西儒耳目資|西儒耳目资|1792宜興|1792宜兴|鄭張上古|郑张上古|白[－\-—]?沙上古/u;

export const GY_PACKED_SLOTS: ReadonlyArray<
  readonly [slotIndex: number, name: string, shortName: string, duplicateBuiltinId: string, duplicateKind: 'exact' | '']
> = [
  [4, '廣韻 · 高本漢擬音', '高本漢', 'builtin:ltc-karlgren', 'exact'],
  [5, '廣韻 · 王力（1957）擬音', '王力1957', 'builtin:ltc-wangli', 'exact'],
  [6, '廣韻 · 王力（1985）擬音', '王力1985', '', ''],
  [7, '廣韻 · 李榮擬音', '李榮', '', ''],
  [8, '廣韻 · 邵榮芬擬音', '邵榮芬', '', ''],
  [9, '廣韻 · 蒲立本擬音', '蒲立本', '', ''],
  [10, '廣韻 · 鄭張尚芳擬音', '鄭張中古', 'builtin:ltc-zhengzhang', 'exact'],
  [11, '廣韻 · 潘悟雲（2000）擬音', '潘悟雲2000', '', ''],
  [12, '廣韻 · 潘悟雲（2013）擬音', '潘悟雲2013', '', ''],
  [13, '廣韻 · 潘悟雲（2023）擬音', '潘悟雲2023', 'builtin:ltc-panwuyun', 'exact'],
  [14, '廣韻字表 · unt（2026 切韻擬音 RTR）', 'unt切韻RTR', 'builtin:ltc-unt', 'exact'],
  [15, '廣韻字表 · unt（2026 切韻擬音 ATR）', 'unt切韻ATR', '', ''],
  [16, '廣韻字表 · unt（2023 切韻通俗擬音）', 'unt通俗', '', ''],
  [17, '廣韻 · msoeg 擬音', 'msoeg', 'builtin:ltc-msoeg', 'exact'],
];

export const ZT_PACKED_SLOTS: ReadonlyArray<
  readonly [slotIndex: number, name: string, shortName: string, duplicateBuiltinId: string, duplicateKind: 'exact' | '']
> = [
  [0, '中唐（韻圖）· unt 擬音', '中唐unt', 'builtin:ltc-mid-tang', 'exact'],
  [1, '中唐（韻圖）· 辛克擬音', '中唐辛克', '', ''],
];

export const ZYYY_PACKED_SLOTS: ReadonlyArray<
  readonly [slotIndex: number, name: string, shortName: string, duplicateBuiltinId: string, duplicateKind: 'exact' | '']
> = [
  [0, '中原音韻 · 楊耐思擬音', '中原楊耐思', '', ''],
  [1, '中原音韻 · 寧繼福擬音', '中原寧繼福', '', ''],
  [2, '中原音韻 · 薛鳳生（音位）', '中原薛鳳生', '', ''],
  [3, '中原音韻 · unt（音位）', '中原unt音位', '', ''],
  [4, '中原音韻 · unt 擬音', '中原unt', 'builtin:ltc-zhongyuan', 'exact'],
];

export const BUILTIN_HISTORICAL_DUPLICATE_RULES: ReadonlyArray<
  readonly [pattern: RegExp, builtinId: string, kind: 'exact' | 'upgrade']
> = [
  [/鄭張上古|郑张上古|^SG$/u, 'builtin:ltc-zhengzhang-oc', 'upgrade'],
  [/白[－\-—]?沙上古|白一平/u, 'builtin:ltc-sagart2019-oc', 'upgrade'],
  [/老國音|老国音/u, 'builtin:ltc-onp', 'exact'],
  [/盛唐|平水韻/u, 'builtin:ltc-high-tang', 'exact'],
  [/北宋|聲音唱和/u, 'builtin:ltc-n-song', 'exact'],
  [/蒙古字韻/u, 'builtin:ltc-mongol', 'exact'],
  [/pboc|nulll/iu, 'builtin:ltc-pboc', 'exact'],
  [/許思萊.*上古|\bocm\b/iu, 'builtin:ltc-schuessler-oc', 'exact'],
  [/(?:許思萊.*(?:東漢|後漢)|\blhan\b)/iu, 'builtin:ltc-schuessler-lhan', 'exact'],
  [/王力上古/u, 'builtin:ltc-wangli-oc', 'exact'],
  [/李方桂/u, 'builtin:ltc-lifangkuei-oc', 'exact'],
  [/古韻實用|polyhedron/iu, 'builtin:ltc-polyhedron', 'exact'],
];

export const BUILTIN_DIALECT_DUPLICATE_RULES: ReadonlyArray<
  readonly [pattern: RegExp, builtinId: string, kind: 'complementary']
> = [
  [/^(?:臺北|台北)(?:話|话)?$/u, 'builtin:dia-nan-tw', 'complementary'],
  [/^(?:梅縣|梅县)(?:話|话)?$/u, 'builtin:dia-hak-mh', 'complementary'],
  [/^(?:成都)(?:話|话)?$/u, 'builtin:dia-cmn-cd', 'complementary'],
  [/^(?:上海)(?:閒話|闲话|話|话)?$/u, 'builtin:dia-wuu-sh', 'complementary'],
];

export const STANDALONE_HISTORICAL_KEYS = new Set([
  '廣韻',
  'GY',
  '中唐',
  'ZT',
  '中原音韻',
  'ZYYY',
  '鄭張上古',
  'SG',
  '白－沙上古',
  '白沙上古',
  'BA',
  '老國音',
  '西儒耳目資',
  '1792宜興',
]);

export type McpToneEntry = readonly [val: string, name: string];
export type McpTonesMap = Record<string, McpToneEntry>;

export interface McpIndexedItem extends McpDictDialectMeta {
  sourceColumn: string;
  packedKind: '' | 'gy' | 'zt' | 'zyyy';
  packedSlot: number;
  historicalKind: '' | 'baisha' | 'old_chinese';
  tonesMap: McpTonesMap;
  isNonIpaMeta: boolean;
  isTonelessMeta: boolean;
  mapLevel: number;
  adminLevel: string;
  isIsland: boolean;
  origIdx: number;
  nameFold: string;
  shortFold: string;
  hayFold: string;
}

const GY_FOUR_TONE_CHAO: Record<string, string> = {
  平: '˧',
  上: '˧˥',
  去: '˥˩',
  入: '˧',
};

const ZYYY_DEFAULT_TONES: McpTonesMap = {
  '1': ['33', '阴平'],
  '2': ['35', '阳平'],
  '3': ['214', '上声'],
  '4': ['51', '去声'],
};

const ZT_DEFAULT_TONES: McpTonesMap = {
  '1': ['33', '平声'],
  '2': ['35', '上声'],
  '3': ['51', '去声'],
  '4': ['33', '入声'],
};

const MC_YINYANG_NAME_TONES: ReadonlyArray<readonly [string, string]> = [
  ['陰平', '44'],
  ['阴平', '44'],
  ['陽平', '22'],
  ['阳平', '22'],
  ['陰上', '35'],
  ['阴上', '35'],
  ['陽上', '13'],
  ['阳上', '13'],
  ['陰去', '51'],
  ['阴去', '51'],
  ['陽去', '31'],
  ['阳去', '31'],
  ['陰入', '4'],
  ['阴入', '4'],
  ['陽入', '2'],
  ['阳入', '2'],
];

const MC_FOUR_NAME_TONES: ReadonlyArray<readonly [string, string]> = [
  ['平', '33'],
  ['上', '35'],
  ['去', '51'],
  ['入', '3'],
];

const VARIANT_TAG_LABELS: Record<string, string> = {
  '=': '文读',
  '\\': '口语',
  '-': '白读',
  '/': '书面',
  '+': '又读',
  '*': '俗读',
  '@': '训读',
  '?': '存疑',
};

const VARIANT_PRIORITY: Record<string, number> = {
  '': 0,
  '-': 1,
  '\\': 1,
  '=': 1,
  '/': 2,
  '+': 3,
  '*': 4,
  '@': 5,
  '?': 6,
};

const CHAO_MAP: Record<string, string> = { '1': '˩', '2': '˨', '3': '˧', '4': '˦', '5': '˥' };
const SUPER_CHAO_MAP: Record<string, string> = { '¹': '˩', '²': '˨', '³': '˧', '⁴': '˦', '⁵': '˥' };
const CHAO_CHARS = new Set(['˩', '˨', '˧', '˦', '˥', '⁰']);

const PINYIN_DIGRAM_RE =
  /(?:^|[^a-z])(?:zh|ch|sh|[bpmfdtnlgkhjqxrzcsyw]?(?:iang|uang|iong|ang|eng|ing|ong|iao|uai|uei|ian|uan|uen))(?:$|[^a-z])/iu;
const ROMANIZATION_DIGRAM_RE =
  /(?:^|[^a-z])(?:zh|ch|sh|tsh|gw|kw|jyu?|ph|th|kh|[bpmfdtnlgkhjqxrzcsyw]?(?:iang|uang|iong|ang|eng|ing|ong|iao|uai|uei|ian|uan|uen))|(?:ng|aa|oe|eo|oo)(?=[0-9a-z=\\/*+@?-]|$)/iu;
const IPA_EXCLUSIVE_RE =
  /[ŋɕʂʐʑɲɳȵɴɬɮɸβθðɣχʁħʕɦʔɿʅʮʯᴀᴇɔɛɤœøæɑɒʌəɜɞɨʉɯʊɪʏɓɗɠʄʛʰʱʷʲˠˤ˞̩̍̚]/u;
const HAN_RE = /[\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff\u{20000}-\u{3347f}]/u;
const NON_IPA_SCRIPT_RE =
  /[\u3040-\u30ff\u3100-\u312f\uac00-\ud7af\u1100-\u11ff\u0110\u0111\u01a0\u01a1\u01af\u01b0\u1ea0-\u1ebb\u1ebe-\u1ef7]/u;
const SUPER_GLIDE_MAP: Record<string, string> = { '\u1d58': 'ʷ', '\u2071': 'ʲ', '\u02b8': 'ᶣ' };
const SUPER_GLIDE_POST_VOWEL_MAP: Record<string, string> = { '\u1d58': 'u̯', '\u2071': 'i̯', '\u02b8': 'y̯' };
const UNREGISTERED_SUPER_RE = /[ᶻᵛᶾᶡᶽˢᶿˣᶠᶴᶹᵑᵐᵇᵊⱼᶶᵃᵉᵒᵋᵓ]/gu;
const SOLE_SUPER_VOWEL_MAP: ReadonlyArray<readonly [string, string]> = [
  ['ᵃ', 'a'],
  ['ᵉ', 'e'],
  ['ᵒ', 'o'],
  ['ᵋ', 'ɛ'],
  ['ᵓ', 'ɔ'],
];
const VOWEL_CHAR_CLASS = 'aeiouɑɔəɛɪʊɯʌæøœyɿʅʮʯɨʉɜɞɐɒɘɵɶɤᴀᴇɚɝ';
const HAS_ORDINARY_VOWEL_RE = new RegExp(`[${VOWEL_CHAR_CLASS}]`, 'u');
const POST_VOWEL_SUPER_GLIDE_RE = new RegExp(`([${VOWEL_CHAR_CLASS}][\\u0300-\\u036fːˑ]*)([\\u1d58\\u2071\\u02b8])`, 'gu');
const VOWEL_SUPER_NASAL_RE = new RegExp(`([${VOWEL_CHAR_CLASS}][\\u0300-\\u036fːˑ]*)ⁿ`, 'gu');
const VOWEL_SUPER_VELAR_NASAL_RE = new RegExp(`([${VOWEL_CHAR_CLASS}][\\u0300-\\u036fːˑ]*)ᵑ`, 'gu');
const SYLL_DOT_RE = /([mnŋlv])syll\./gu;
const MURMUR_STOP_RE = /([pbtdʈɖcɟkɡqɢʦʣʧʤʨʥ]|d͡?[zʑʐʒ]|t͡?[sɕʂʃ])ɦ/gu;
const STOP_FINAL_RE = /([ptkq])(?=$|[˩˨˧˦˥⁰]+$)/u;
const OUTER_PAREN_RE = /(\{[^}]*\}|\([^)]*\)|（[^）]*）|\[[^\]]*\]|〚[^〛]*〛)/gu;
const PURE_CHAO_PAREN_RE = /^[(（]([1-5˩˨˧˦˥⁰\-~/]+)[)）]$/u;
const TONE_CHARS_TAIL_RE = /([˩˨˧˦˥⁰]+)$/u;
const TRAILING_VARIANT_RE = /([=\\/+*?@-]+)$/u;
const TRAILING_TONE_RUN_RE = /(\d+[a-z]?)$/iu;
const SUPERSCRIPT_DIGITS_RE = /[¹²³⁴⁵]+/gu;
const ASCII_DIGIT_OR_CTRL_RE = /[0-9\x00-\x1f]/u;
const VALID_IPA_LETTER_RE =
  /[a-zA-Zæøœɐɑɒɓɔɕɖɗɘəɚɛɜɞɟɠɡɢɣɤɥɦɧɨɩɪɫɬɭɮɯɰɱɲɳɴɵɶɷɸɹɺɻɼɽɾʀʁʂʃʄʅʆʇʈʉʊʋʌʍʎʏʐʑʒʓʔʕʘʙʛʜʝʞʟʠʡʢʣʤʥʦʧʨʩʪʫɿʮʯᴀᴇŋçðθβχȵȶȡ]/u;
const OC_FIRST_VOWEL_RE = /[aeiouɑɔəɛɪʊɯʌæøœy]/u;

export function parseMcpTonesJson(rawTones: unknown): McpTonesMap {
  if (!rawTones) return {};
  let data: unknown = rawTones;
  if (typeof rawTones === 'string') {
    try {
      data = JSON.parse(rawTones);
    } catch {
      return {};
    }
  }
  if (!data || typeof data !== 'object' || Array.isArray(data)) return {};
  const out: McpTonesMap = Object.create(null);
  for (const [rawKey, v] of Object.entries(data as Record<string, unknown>)) {
    const key = String(rawKey).trim().toLowerCase();
    if (!key) continue;
    if (Array.isArray(v) && v.length >= 1) {
      const val = String(v[0] ?? '').trim();
      const name = v.length >= 4 ? String(v[3] ?? '').trim() : '';
      out[key] = [val, name];
    } else if (typeof v === 'string') {
      out[key] = [v.trim(), ''];
    }
  }
  return out;
}

export function fillHistoricalEmptyTones(
  tonesMap: McpTonesMap,
  profile: 'zyyy' | 'mc',
): McpTonesMap {
  const entries = Object.entries(tonesMap);
  if (profile === 'zyyy') {
    if (!entries.length) return { ...ZYYY_DEFAULT_TONES };
    const filled: McpTonesMap = Object.create(null);
    for (const [k, [val, origName]] of entries) {
      if (val) {
        filled[k] = [val, origName];
        continue;
      }
      let name = origName;
      let resolved = '';
      if (name.includes('陰平') || name.includes('阴平')) resolved = '33';
      else if (name.includes('陽') || name.includes('阳')) resolved = '35';
      else if (name.includes('上')) resolved = '214';
      else if (name.includes('去')) resolved = '51';
      else if (name.includes('入')) resolved = '33';
      if (!resolved && Object.hasOwn(ZYYY_DEFAULT_TONES, k)) {
        const [defVal, defName] = ZYYY_DEFAULT_TONES[k];
        resolved = defVal;
        name = name || defName;
      }
      filled[k] = [resolved, name];
    }
    return filled;
  }

  if (!entries.length) return { ...ZT_DEFAULT_TONES };
  const hasYinYang = entries.some(([, [, n]]) => Boolean(n && /[陰陽阴阳]/u.test(n)));
  const filled: McpTonesMap = Object.create(null);
  for (const [k, [val, origName]] of entries) {
    if (val) {
      filled[k] = [val, origName];
      continue;
    }
    let name = origName;
    let resolved = '';
    if (name) {
      if (hasYinYang) {
        for (const [token, bar] of MC_YINYANG_NAME_TONES) {
          if (name.includes(token)) {
            resolved = bar;
            break;
          }
        }
      }
      if (!resolved) {
        for (const [token, bar] of MC_FOUR_NAME_TONES) {
          if (name.includes(token)) {
            resolved = bar;
            break;
          }
        }
      }
    }
    if (!resolved && Object.hasOwn(ZT_DEFAULT_TONES, k)) {
      const [defVal, defName] = ZT_DEFAULT_TONES[k];
      resolved = defVal;
      name = name || defName;
    }
    filled[k] = [resolved, name];
  }
  return filled;
}

function digitsToChao(rawVal: string): { chao: string; clamped6: boolean } {
  const trimmed = rawVal.trim();
  if (trimmed === '0') return { chao: '⁰', clamped6: false };
  let clamped6 = false;
  let out = '';
  for (const ch of trimmed) {
    if (Object.hasOwn(CHAO_MAP, ch)) out += CHAO_MAP[ch];
    else if (ch === '0') out += '˩';
    else if (ch === '6') {
      out += '˥';
      clamped6 = true;
    } else if (CHAO_CHARS.has(ch)) {
      out += ch;
    }
  }
  return { chao: out, clamped6 };
}

function normalizeHomoglyphs(text: string): string {
  return text
    .replace(/g/gu, 'ɡ')
    .replace(/ǝ/gu, 'ə')
    .replace(/ɂ/gu, 'ʔ')
    .replace(/ş/gu, 'ʂ')
    .replace(/ł/gu, 'ɬ')
    .replace(/ǳ/gu, 'dz');
}

function applyVowelNasalSuper(body: string): string {
  const afterAlveolar = body.replace(VOWEL_SUPER_NASAL_RE, (_m, seg: string) => {
    if (seg.normalize('NFD').includes('\u0303')) return seg;
    return `${seg}\u0303`.normalize('NFC');
  });
  return afterAlveolar.replace(VOWEL_SUPER_VELAR_NASAL_RE, '$1ŋ');
}

function applySuperGlides(body: string): string {
  let out = body.replace(
    POST_VOWEL_SUPER_GLIDE_RE,
    (_m, v: string, sup: string) => `${v}${SUPER_GLIDE_POST_VOWEL_MAP[sup] ?? sup}`,
  );
  for (const [supCh, glideCh] of Object.entries(SUPER_GLIDE_MAP)) {
    out = out.split(supCh).join(glideCh);
  }
  return out;
}

function stripOrPromoteUnregisteredSupers(body: string): string {
  UNREGISTERED_SUPER_RE.lastIndex = 0;
  if (!UNREGISTERED_SUPER_RE.test(body)) return body;
  let out = body;
  if (!HAS_ORDINARY_VOWEL_RE.test(out)) {
    for (const [supV, fullV] of SOLE_SUPER_VOWEL_MAP) {
      if (out.includes(supV)) {
        out = out.replace(supV, fullV);
        break;
      }
    }
  }
  return out.replace(UNREGISTERED_SUPER_RE, '');
}

function isValidSynthIpa(ipa: string): boolean {
  if (!ipa) return false;
  if (HAN_RE.test(ipa) || NON_IPA_SCRIPT_RE.test(ipa)) return false;
  if (ASCII_DIGIT_OR_CTRL_RE.test(ipa)) return false;
  for (const ch of '()（）{}[]<>/\\*`~·・') {
    if (ipa.includes(ch)) return false;
  }
  return VALID_IPA_LETTER_RE.test(ipa.normalize('NFD'));
}

function splitOuterTokensWithMidSlash(text: string): string[] {
  const chunks: string[] = [];
  let buf = '';
  let depth = 0;
  const s = (text || '').trim();
  const delims = new Set([',', '、', ';', '；', '\t', '\n', ' ']);
  const n = s.length;
  for (let idx = 0; idx < n; idx++) {
    const ch = s[idx];
    if ('({[（〚'.includes(ch)) {
      depth += 1;
      buf += ch;
    } else if (')}]）〛'.includes(ch)) {
      depth = Math.max(0, depth - 1);
      buf += ch;
    } else if (depth === 0 && delims.has(ch)) {
      const tok = buf.trim();
      if (tok) chunks.push(tok);
      buf = '';
    } else if (
      depth === 0 &&
      ch === '/' &&
      buf.length > 0 &&
      idx + 1 < n &&
      !delims.has(s[idx + 1]) &&
      s[idx + 1] !== '/' &&
      s[idx + 1] !== ')'
    ) {
      const tok = buf.trim();
      if (tok) chunks.push(tok);
      buf = '';
    } else {
      buf += ch;
    }
  }
  const lastTok = buf.trim();
  if (lastTok) chunks.push(lastTok);
  return chunks;
}

function splitOuterTokens(text: string): string[] {
  const chunks: string[] = [];
  let buf = '';
  let depth = 0;
  for (const ch of (text || '').trim()) {
    if ('({[（〚'.includes(ch)) {
      depth += 1;
      buf += ch;
    } else if (')}]）〛'.includes(ch)) {
      depth = Math.max(0, depth - 1);
      buf += ch;
    } else if (depth === 0 && ',、;；\t\n '.includes(ch)) {
      const tok = buf.trim();
      if (tok) chunks.push(tok);
      buf = '';
    } else {
      buf += ch;
    }
  }
  const lastTok = buf.trim();
  if (lastTok) chunks.push(lastTok);
  return chunks;
}

function replaceSuperscriptDigits(text: string): string {
  return text.replace(SUPERSCRIPT_DIGITS_RE, (m) => {
    let out = '';
    for (const c of m) out += SUPER_CHAO_MAP[c] ?? c;
    return out;
  });
}

function applySinologicalPhonemeNormalization(rawBody: string): {
  body: string;
  displayBody: string;
  mutatedNotice: boolean;
} {
  const displayBody = normalizeHomoglyphs(rawBody)
    .replace(/ʻ/gu, 'ʰ')
    .replace(SYLL_DOT_RE, '$1\u030d')
    .replace(/(tɕ|tʂ|tʃ|ts|dʑ|dʐ|dʒ|dz|pf|kx|[pbtdʈɖcɟkɡqɢʦʣʧʤʨʥ])'/gu, '$1ʰ');

  let body = displayBody
    .replace(/z[\u0329\u030d]/gu, 'ɿ')
    .replace(/ʐ[\u0329\u030d]/gu, 'ʅ')
    .replace(/([mnŋlv])\u030d/gu, '$1\u0329')
    .replace(STOP_FINAL_RE, '$1̚')
    .replace(/ʔ̚/gu, 'ʔ')
    .replace(/ʔʰ/gu, 'ʔ');

  let mutatedNotice = false;
  if (MURMUR_STOP_RE.test(body)) {
    mutatedNotice = true;
    body = body.replace(MURMUR_STOP_RE, '$1ʱ');
  }
  const afterGlides = applySuperGlides(body);
  if (afterGlides !== body) {
    mutatedNotice = true;
    body = afterGlides;
  }
  const afterNasal = applyVowelNasalSuper(body);
  if (afterNasal !== body) {
    mutatedNotice = true;
    body = afterNasal;
  }
  if (body.includes('·') || body.includes('・')) {
    mutatedNotice = true;
    body = body.replace(/[·・]/gu, '');
  }
  UNREGISTERED_SUPER_RE.lastIndex = 0;
  if (UNREGISTERED_SUPER_RE.test(body)) {
    mutatedNotice = true;
    body = stripOrPromoteUnregisteredSupers(body);
  }
  return { body, displayBody, mutatedNotice };
}

export function normalizeMcpDictCell(rawCell: string, tonesMap?: McpTonesMap): McpDictReading[] {
  const text = (rawCell || '').trim();
  if (!text || text === '□' || text === '-' || text === '—' || text === '/') return [];
  const tones = tonesMap ?? {};
  const chunks = splitOuterTokensWithMidSlash(text);

  interface RankedReading extends McpDictReading {
    _priority: number;
  }
  const normalizedItems: RankedReading[] = [];
  const seenIpa = new Set<string>();

  for (const rawTok of chunks) {
    if (!rawTok || rawTok === '□' || rawTok === '-' || rawTok === '—') continue;
    const notes: string[] = [];
    const parenNotes: string[] = [];
    let sandhiSuffix = '';

    let body = rawTok.replace(OUTER_PAREN_RE, (seg, _g1, offset: number) => {
      if (PURE_CHAO_PAREN_RE.test(seg) && offset + seg.length === rawTok.length) {
        const inner = replaceSuperscriptDigits(seg.slice(1, -1));
        const { chao } = digitsToChao(inner);
        if (chao) sandhiSuffix = chao;
        return '';
      }
      const innerClean = seg.slice(1, -1).trim();
      if (innerClean) {
        notes.push(innerClean);
        parenNotes.push(innerClean);
      }
      return '';
    }).trim();
    if (!body) continue;

    let variantCode = '';
    const readingTags: string[] = [];
    const addTag = (tag?: string): void => {
      if (tag && !readingTags.includes(tag)) readingTags.push(tag);
    };
    const mVar = TRAILING_VARIANT_RE.exec(body);
    if (mVar) {
      const run = mVar[1];
      variantCode = run[0] ?? '';
      body = body.slice(0, body.length - run.length).trim();
      for (const ch of run) {
        addTag(MCPDICT_VARIANT_CODE_TO_TAG[ch]);
        const vLabel = VARIANT_TAG_LABELS[ch];
        if (vLabel) notes.push(vLabel);
      }
    }
    const glossParts: string[] = [];
    for (const pNote of parenNotes) {
      const extracted = extractReadingTagsFromNote(pNote);
      for (const tag of extracted.tags) addTag(tag);
      if (extracted.gloss && !glossParts.includes(extracted.gloss)) {
        glossParts.push(extracted.gloss);
      }
    }

    body = replaceSuperscriptDigits(body);

    let toneClass = '';
    let toneName = '';
    let toneBars = '';
    const mTkey = TRAILING_TONE_RUN_RE.exec(body);
    if (mTkey) {
      const candKey = mTkey[1].toLowerCase();
      const hasToneTable = Object.keys(tones).length > 0;
      if (Object.hasOwn(tones, candKey)) {
        toneClass = candKey;
        const [tVal, tName] = tones[candKey];
        toneName = tName;
        body = body.slice(0, body.length - candKey.length);
        if (tVal === '0' || (!tVal && candKey === '0')) {
          toneBars = '⁰';
        } else if (tVal) {
          let primaryVal = tVal.split(/[/~]/u)[0];
          if (tVal.includes('/') || tVal.includes('~')) notes.push(`多调值:${tVal}`);
          if (primaryVal.includes('-')) {
            const citPart = primaryVal.split('-', 1)[0];
            notes.push(`连读:${primaryVal}`);
            primaryVal = citPart;
          }
          primaryVal = primaryVal.replace(/^_+|_+$/gu, '').trim();
          const conv = digitsToChao(primaryVal);
          toneBars = conv.chao;
          if (conv.clamped6) notes.push(`原调值:${tVal}`);
        }
      } else if (
        (!hasToneTable && /^(?:[1-6]{1,4}|0)$/u.test(candKey)) ||
        (hasToneTable && /^(?:[1-6]{2,4}|0)$/u.test(candKey))
      ) {
        body = body.slice(0, body.length - candKey.length);
        if (candKey === '0') {
          toneBars = '⁰';
        } else {
          const conv = digitsToChao(candKey);
          toneBars = conv.chao;
          if (conv.clamped6) notes.push(`原调值:${candKey}`);
        }
      } else if (hasToneTable && /^[1-9][a-z]?$/u.test(candKey)) {
        // Unmapped tone-class key when tonesMap exists: strip key without fabricating a fake Chao pitch
        body = body.slice(0, body.length - candKey.length);
        toneClass = candKey;
        notes.push(`未定义调类:${candKey}`);
      }
    } else {
      const mExistingTone = TONE_CHARS_TAIL_RE.exec(body);
      if (mExistingTone) {
        toneBars = mExistingTone[1];
        body = body.slice(0, body.length - toneBars.length);
      }
    }

    if (sandhiSuffix && toneBars) {
      notes.push(`变调:(${sandhiSuffix})`);
    }

    const normRes = applySinologicalPhonemeNormalization(body);
    body = normRes.body;
    const displayIpa = (normRes.displayBody + toneBars).normalize('NFC').trim();
    if (normRes.mutatedNotice) notes.push(`原式:${rawTok}`);

    const ipa = (body + toneBars).normalize('NFC').trim();
    if (!isValidSynthIpa(ipa) || seenIpa.has(ipa)) continue;
    seenIpa.add(ipa);

    const dedupNotes: string[] = [];
    for (const n of notes) {
      if (n && !dedupNotes.includes(n)) dedupNotes.push(n);
    }
    normalizedItems.push({
      ipa,
      displayIpa,
      raw: rawTok,
      toneClass,
      toneName,
      variantTag: VARIANT_TAG_LABELS[variantCode] ?? '',
      ...(readingTags.length ? { tags: readingTags } : {}),
      ...(glossParts.length ? { gloss: glossParts.join(' · ').slice(0, 40) } : {}),
      note: dedupNotes.join('；'),
      _priority: VARIANT_PRIORITY[variantCode] ?? 9,
    });
  }

  normalizedItems.sort((a, b) => a._priority - b._priority);
  return normalizedItems.map(({ _priority: _p, ...rest }) => rest);
}

function stripCombiningToneAccents(text: string): string {
  const nfd = text.normalize('NFD');
  let cleaned = '';
  for (const ch of nfd) {
    if (ch !== '\u0301' && ch !== '\u0300' && ch !== '\u0302' && ch !== '\u0304' && ch !== '\u030c') {
      cleaned += ch;
    }
  }
  return cleaned.normalize('NFC');
}

export function normalizeGyPackedCell(rawCell: string, slot: number): McpDictReading[] {
  const out: McpDictReading[] = [];
  const seenIpa = new Set<string>();
  for (const tok of splitOuterTokens(rawCell)) {
    if (!tok.includes('/')) continue;
    const ss = tok.split('/');
    if (ss.length <= slot) continue;
    const slotRaw = ss[slot].trim();
    if (!slotRaw || slotRaw === '□' || slotRaw === '-' || slotRaw === '—') continue;
    const desc = ss.length > 18 ? ss[18].trim() : '';
    const fanqie = ss.length > 23 ? ss[23].trim() : '';
    const toneChar = desc ? desc.slice(-1) : '';
    let toneBar = GY_FOUR_TONE_CHAO[toneChar] ?? '';

    let body = slotRaw.replace(/\*/gu, '');
    const displayIpa = normalizeHomoglyphs(body).replace(/ʻ/gu, 'ʰ').normalize('NFC').trim();
    const mChao = TONE_CHARS_TAIL_RE.exec(body);
    if (mChao) {
      if (!toneBar) toneBar = mChao[1];
      body = body.slice(0, body.length - mChao[1].length);
    } else {
      body = stripCombiningToneAccents(body);
      if (body.endsWith('X') || body.endsWith('H')) {
        if (!toneBar) toneBar = body.endsWith('X') ? '˧˥' : '˥˩';
        body = body.slice(0, -1);
      } else if (toneChar === '上' && (body.endsWith('q') || body.endsWith('ʔ'))) {
        body = body.slice(0, -1);
      } else if (
        toneChar === '去' &&
        (body.endsWith('h') || (body.endsWith('d') && (slot === 14 || slot === 15 || slot === 16 || slot === 17)))
      ) {
        body = body.slice(0, -1);
      } else if (!toneBar && (body.endsWith('q') || body.endsWith('h')) && (slot >= 14 && slot <= 17)) {
        if (body.endsWith('q')) {
          toneBar = '˧˥';
          body = body.slice(0, -1);
        } else {
          toneBar = '˥˩';
          body = body.slice(0, -1);
        }
      }
    }

    body = normalizeHomoglyphs(body).replace(/[ʻ']/gu, 'ʰ');
    body = applySuperGlides(body);
    body = applyVowelNasalSuper(body);
    body = body
      .replace(/z[\u0329\u030d]/gu, 'ɿ')
      .replace(/ʐ[\u0329\u030d]/gu, 'ʅ')
      .replace(/([mnŋlv])\u030d/gu, '$1\u0329')
      .replace(MURMUR_STOP_RE, '$1ʱ');
    body = stripOrPromoteUnregisteredSupers(body)
      .replace(STOP_FINAL_RE, '$1̚')
      .replace(/ʔ̚/gu, 'ʔ')
      .replace(/ʔʰ/gu, 'ʔ');

    const ipa = (body + toneBar).normalize('NFC').trim();
    if (!isValidSynthIpa(ipa) || seenIpa.has(ipa)) continue;
    seenIpa.add(ipa);
    const fanqieLabel = fanqie ? (fanqie.endsWith('切') ? fanqie : `${fanqie}切`) : '';
    const noteParts = [desc, fanqieLabel, `原式:${slotRaw}`].filter(Boolean);
    out.push({
      ipa,
      displayIpa,
      raw: slotRaw,
      toneClass: toneChar,
      toneName: toneChar ? `${toneChar}聲` : '',
      variantTag: '',
      note: noteParts.join(' · '),
    });
  }
  return out;
}

export function normalizePackedZyyyOrZtCell(
  rawCell: string,
  slot: number,
  kind: 'zyyy' | 'zt',
  tonesMap: McpTonesMap,
): McpDictReading[] {
  const effTones = fillHistoricalEmptyTones(tonesMap, kind === 'zyyy' ? 'zyyy' : 'mc');
  const out: McpDictReading[] = [];
  const seen = new Set<string>();
  for (const tok of splitOuterTokens(rawCell)) {
    let extraNote = '';
    let cleanTok = tok;
    if (cleanTok.startsWith('**') && cleanTok.endsWith('**') && cleanTok.length > 4) {
      cleanTok = cleanTok.slice(2, -2);
      extraNote = '入派三聲/去作陽';
    }
    const parts = cleanTok.split('/');
    if (parts.length <= slot) continue;
    const subRaw = parts[slot].trim();
    if (!subRaw || subRaw === '□' || subRaw === '-' || subRaw === '—') continue;
    for (const item of normalizeMcpDictCell(subRaw, effTones)) {
      if (seen.has(item.ipa)) continue;
      seen.add(item.ipa);
      out.push({
        ...item,
        note: extraNote ? (item.note ? `${extraNote}；${item.note}` : extraNote) : item.note,
      });
    }
  }
  return out;
}

function convertOcVoicelessOnset(body: string): string {
  const mV = OC_FIRST_VOWEL_RE.exec(body);
  const splitAt = mV ? mV.index : body.length;
  let onset = body.slice(0, splitAt);
  const rest = body.slice(splitAt);
  const pairs: ReadonlyArray<readonly [string, string]> = [
    ['hng', 'ŋ̊'],
    ['hŋ', 'ŋ̊'],
    ['hm', 'm̥'],
    ['hn', 'n̥'],
    ['hl', 'l̥'],
    ['hr', 'r̥'],
    ['hw', 'w̥'],
  ];
  for (const [src, dst] of pairs) {
    if (onset.includes(src)) onset = onset.split(src).join(dst);
  }
  return onset + rest;
}

function assimilateBaishaNPrefix(body: string): string {
  if (!body.includes('N')) return body;
  return body.replace(/(?:^|(?<=[.\s-]))N-?([a-zɡɢʔʁɦ])/gu, (_m, nxt: string) => {
    if ('pbm'.includes(nxt)) return `m${nxt}`;
    if ('kɡŋ'.includes(nxt)) return `ŋ${nxt}`;
    if ('qɢ'.includes(nxt)) return `ɴ${nxt}`;
    if ('tdszlrn'.includes(nxt)) return `n${nxt}`;
    return `ɴ${nxt}`;
  });
}

export function normalizeHistoricalOcCell(rawCell: string, ocKind: 'baisha' | 'old_chinese'): McpDictReading[] {
  const text = (rawCell || '').trim();
  if (!text || text === '□' || text === '-' || text === '—' || text === '/') return [];
  const out: McpDictReading[] = [];
  const seen = new Set<string>();
  for (const tok of splitOuterTokensWithMidSlash(text)) {
    const notes: string[] = [`原式:${tok}`];
    let body = tok
      .replace(/．/gu, '.')
      .replace(/－/gu, '-')
      .replace(/（/gu, '(')
      .replace(/）/gu, ')')
      .replace(/［/gu, '[')
      .replace(/］/gu, ']')
      .replace(/〈/gu, '<')
      .replace(/〉/gu, '>');

    let vTag = '';
    const ocTags: string[] = [];
    const ocGlossParts: string[] = [];
    const addOcTag = (tag?: string): void => {
      if (tag && !ocTags.includes(tag)) ocTags.push(tag);
    };
    const mVar = TRAILING_VARIANT_RE.exec(body);
    if (mVar) {
      const run = mVar[1];
      vTag = VARIANT_TAG_LABELS[run[0] ?? ''] ?? '';
      for (const ch of run) {
        addOcTag(MCPDICT_VARIANT_CODE_TO_TAG[ch]);
        const lbl = VARIANT_TAG_LABELS[ch];
        if (lbl) notes.push(lbl);
      }
      body = body.slice(0, body.length - run.length);
    }

    body = body.replace(OUTER_PAREN_RE, (seg) => {
      if (seg.startsWith('[')) return seg;
      if (ocKind === 'baisha' && seg.startsWith('(') && !HAN_RE.test(seg)) return seg;
      const inner = seg.slice(1, -1).trim();
      if (inner) {
        notes.push(inner);
        const extracted = extractReadingTagsFromNote(inner);
        for (const tag of extracted.tags) addOcTag(tag);
        if (extracted.gloss && !ocGlossParts.includes(extracted.gloss)) {
          ocGlossParts.push(extracted.gloss);
        }
      }
      return '';
    });
    let dispRaw = body.replace(/[*~]/gu, '').trim();
    if (ocKind === 'baisha') {
      dispRaw = dispRaw.replace(/G/gu, 'ɢ').replace(/ˁ/gu, 'ˤ').replace(/@/gu, 'ə');
    }
    const displayIpa = normalizeHomoglyphs(dispRaw).normalize('NFC').trim();

    body = body.replace(/[*~·・]/gu, '');

    if (ocKind === 'baisha') {
      body = body
        .replace(/\([^)]*\)/gu, '')
        .replace(/[\[\]<>]/gu, '')
        .replace(/G/gu, 'ɢ')
        .replace(/ˁ/gu, 'ˤ')
        .replace(/@/gu, 'ə')
        .replace(/(?:^|\b)C(?:ə[.-]?|[.-])/gu, '');
      body = assimilateBaishaNPrefix(body)
        .replace(/[-.]/gu, '')
        .replace(/([ptkq])h/gu, '$1ʰ')
        .replace(/ng/gu, 'ŋ');
    } else {
      body = body
        .replace(/(?:^|\b)C(?:ə[.-]?|[.-])/gu, '')
        .replace(/[\[\]<>.\-]/gu, '')
        .replace(/([ptk])h/gu, '$1ʰ');
      body = convertOcVoicelessOnset(body)
        .replace(/ng/gu, 'ŋ')
        .replace(/q$/u, 'ʔ');
    }

    body = normalizeHomoglyphs(replaceSuperscriptDigits(body))
      .replace(/ʻ/gu, 'ʰ')
      .replace(/'/gu, '')
      .replace(/ẘ/gu, 'w̥');
    body = applySuperGlides(body);
    body = applyVowelNasalSuper(body);
    body = stripOrPromoteUnregisteredSupers(body.replace(MURMUR_STOP_RE, '$1ʱ'))
      .replace(/ʔ̚/gu, 'ʔ')
      .replace(/ʔʰ/gu, 'ʔ');

    const ipa = body.normalize('NFC').trim();
    if (!isValidSynthIpa(ipa) || seen.has(ipa)) continue;
    seen.add(ipa);
    out.push({
      ipa,
      displayIpa: displayIpa || ipa,
      raw: tok,
      toneClass: '',
      toneName: '',
      variantTag: vTag,
      ...(ocTags.length ? { tags: ocTags } : {}),
      ...(ocGlossParts.length ? { gloss: ocGlossParts.join(' · ').slice(0, 40) } : {}),
      note: notes.filter(Boolean).join(' · '),
    });
  }
  return out;
}

export function normalizeMcpDictItemCell(
  item: Pick<McpIndexedItem, 'packedKind' | 'packedSlot' | 'historicalKind' | 'tonesMap'>,
  rawCell: string,
): McpDictReading[] {
  if (item.packedKind === 'gy') return normalizeGyPackedCell(rawCell, item.packedSlot);
  if (item.packedKind === 'zyyy' || item.packedKind === 'zt') {
    return normalizePackedZyyyOrZtCell(rawCell, item.packedSlot, item.packedKind, item.tonesMap);
  }
  if (item.historicalKind === 'baisha' || item.historicalKind === 'old_chinese') {
    return normalizeHistoricalOcCell(rawCell, item.historicalKind);
  }
  return normalizeMcpDictCell(rawCell, item.tonesMap);
}

export function probeMcpDialectSamples(
  item: Pick<McpIndexedItem, 'isNonIpaMeta' | 'isHistorical' | 'isTonelessMeta' | 'packedKind' | 'packedSlot' | 'historicalKind' | 'tonesMap'>,
  sampleCells: readonly string[],
): { synthTier: 'ipa_ready' | 'lookup_only'; probeReason: string; isToneless: boolean } {
  if (item.isNonIpaMeta) {
    return {
      synthTier: 'lookup_only',
      probeReason: '词表元数据标注为字书/编码或非 IPA 拼写方案',
      isToneless: false,
    };
  }
  if (!sampleCells.length) {
    return { synthTier: 'lookup_only', probeReason: '无可用读音样本', isToneless: Boolean(item.isTonelessMeta) };
  }
  if (item.packedKind || item.historicalKind) {
    let validPacked = 0;
    for (const cell of sampleCells) {
      if (normalizeMcpDictItemCell(item, cell).length > 0) validPacked += 1;
    }
    const ratio = validPacked / sampleCells.length;
    if (ratio >= 0.65) {
      return { synthTier: 'ipa_ready', probeReason: '', isToneless: false };
    }
    return {
      synthTier: 'lookup_only',
      probeReason: `历史音标有效解析率 ${Math.round(100 * ratio)}% 低于阈值`,
      isToneless: false,
    };
  }

  const tonesMap = item.tonesMap ?? {};
  const hasTones = Object.keys(tonesMap).length > 0;
  let hanziCount = 0;
  let nonIpaScriptCount = 0;
  let pinyinDigramCount = 0;
  let romanDigramCount = 0;
  let ipaExclusiveCount = 0;
  let toneKeyTotal = 0;
  let toneKeyHits = 0;
  let validNormalized = 0;
  let withChaoTone = 0;
  let totalReadings = 0;

  for (const cell of sampleCells) {
    const stripped = cell.replace(OUTER_PAREN_RE, '').trim();
    if (!stripped) continue;
    totalReadings += 1;
    if (HAN_RE.test(stripped)) hanziCount += 1;
    if (NON_IPA_SCRIPT_RE.test(stripped)) nonIpaScriptCount += 1;
    if (PINYIN_DIGRAM_RE.test(stripped)) pinyinDigramCount += 1;
    if (ROMANIZATION_DIGRAM_RE.test(stripped)) romanDigramCount += 1;
    if (IPA_EXCLUSIVE_RE.test(stripped)) ipaExclusiveCount += 1;
    const firstPart = (stripped.split(',')[0] ?? '').split(/\s+/u)[0] ?? '';
    const cleanVar = firstPart.replace(TRAILING_VARIANT_RE, '').trim();
    const mTk = TRAILING_TONE_RUN_RE.exec(cleanVar);
    if (hasTones && mTk) {
      toneKeyTotal += 1;
      const tk = mTk[1].toLowerCase();
      if (Object.hasOwn(tonesMap, tk) || /^(?:[1-6]{2,4}|0)$/u.test(tk)) {
        toneKeyHits += 1;
      }
    }
    const norm = normalizeMcpDictCell(cell, tonesMap);
    if (norm.length > 0) {
      validNormalized += 1;
      if (norm.some((r) => TONE_CHARS_TAIL_RE.test(r.ipa))) {
        withChaoTone += 1;
      }
    }
  }

  const isToneless =
    !item.isHistorical &&
    (Boolean(item.isTonelessMeta) || (validNormalized > 0 && withChaoTone / validNormalized < 0.2));

  if (totalReadings === 0) {
    return { synthTier: 'lookup_only', probeReason: '无有效样本条目', isToneless };
  }
  if (hanziCount / totalReadings > 0.05) {
    return { synthTier: 'lookup_only', probeReason: '含汉字反切/直音或释义，非纯 IPA 表', isToneless };
  }
  if (nonIpaScriptCount / totalReadings > 0.05) {
    return { synthTier: 'lookup_only', probeReason: '含假名/谚文/国语字等非 IPA 文字', isToneless };
  }
  if (
    (pinyinDigramCount / totalReadings > 0.25 || romanDigramCount / totalReadings > 0.12) &&
    ipaExclusiveCount === 0
  ) {
    return {
      synthTier: 'lookup_only',
      probeReason: '疑似粤拼/台罗/拼音等纯拉丁罗马字拼写方案，非标准 IPA',
      isToneless,
    };
  }
  if (hasTones && toneKeyTotal >= 10 && toneKeyHits / toneKeyTotal < 0.7) {
    return { synthTier: 'lookup_only', probeReason: '读音调类与声调调值定义匹配度低于 70%', isToneless };
  }
  if (validNormalized / totalReadings < 0.9) {
    return {
      synthTier: 'lookup_only',
      probeReason: `音标规范准入率 ${Math.round((100 * validNormalized) / totalReadings)}% 低于阈值`,
      isToneless,
    };
  }
  return { synthTier: 'ipa_ready', probeReason: '', isToneless };
}

export interface ParsedMcpTsvRow {
  words: string[];
  rawCell: string;
  rowNote: string;
}

export function parseMcpDictTsvRows(tsvText: string): ParsedMcpTsvRow[] {
  const rows: ParsedMcpTsvRow[] = [];
  for (const rawLine of tsvText.split(/\r?\n/u)) {
    if (!rawLine || rawLine.startsWith('#')) continue;
    const tab1 = rawLine.indexOf('\t');
    if (tab1 <= 0) continue;
    const rawWord = rawLine.slice(0, tab1);
    const rest = rawLine.slice(tab1 + 1);
    const tab2 = rest.indexOf('\t');
    const rawCell = (tab2 >= 0 ? rest.slice(0, tab2) : rest).trim();
    if (!rawCell) continue;
    const rowNote = (tab2 >= 0 ? rest.slice(tab2 + 1) : '').trim();
    const words = rawWord
      .split(/\s+/u)
      .map((w) => w.trim())
      .filter((w) => w.length > 0 && w !== '□');
    if (!words.length) continue;
    rows.push({ words, rawCell, rowNote });
  }
  return rows;
}

export function buildMcpExportFromTsv(
  item: McpIndexedItem,
  tsvText: string,
  variantsMap?: Map<string, Set<string>>,
): {
  probe: { synthTier: 'ipa_ready' | 'lookup_only'; probeReason: string; isToneless: boolean };
  response: McpDictExportResponse;
} {
  const parsedRows = parseMcpDictTsvRows(tsvText);
  const sampleCells = parsedRows.slice(0, 120).map((r) => r.rawCell);
  const probe = probeMcpDialectSamples(item, sampleCells);

  const toPublicMeta = (wordCount: number): McpDictDialectMeta => ({
    langKey: item.langKey,
    name: item.name,
    shortName: item.shortName,
    location: item.location,
    province: item.province,
    atlasPartition: item.atlasPartition,
    partition: item.partition,
    wordCount,
    toneSummary: item.toneSummary,
    sourceBook: item.sourceBook,
    reference: item.reference,
    isHistorical: item.isHistorical,
    isMicro: wordCount > 0 && wordCount < 500,
    isToneless: probe.isToneless,
    synthTier: probe.synthTier,
    probeReason: probe.probeReason,
    duplicateBuiltinId: item.duplicateBuiltinId,
    duplicateKind: item.duplicateKind,
  });

  if (probe.synthTier === 'lookup_only') {
    return {
      probe,
      response: {
        ok: true,
        dialect: toPublicMeta(item.wordCount || parsedRows.length),
        totalRows: parsedRows.length,
        validCount: 0,
        skippedCount: parsedRows.length,
        cleanerVersion: MCPDICT_CLEANER_VERSION,
        entries: [],
      },
    };
  }

  const charReadings = new Map<string, McpDictReading[]>();
  let skippedRows = 0;

  for (const row of parsedRows) {
    const norms = normalizeMcpDictItemCell(item, row.rawCell);
    if (!norms.length) {
      skippedRows += 1;
      continue;
    }
    const rowExtracted = row.rowNote ? extractReadingTagsFromNote(row.rowNote) : null;
    const annotatedNorms = row.rowNote
      ? norms.map((r) => {
          const mergedTags = [...(r.tags ?? [])];
          if (rowExtracted) {
            for (const tag of rowExtracted.tags) {
              if (!mergedTags.includes(tag)) mergedTags.push(tag);
            }
          }
          const glossParts = [r.gloss ?? '', rowExtracted?.gloss ?? ''].filter(Boolean);
          const mergedGloss = [...new Set(glossParts)].join(' · ').slice(0, 40);
          return {
            ...r,
            ...(mergedTags.length ? { tags: mergedTags } : {}),
            ...(mergedGloss ? { gloss: mergedGloss } : {}),
            note: r.note.includes(row.rowNote) ? r.note : r.note ? `${row.rowNote}；${r.note}` : row.rowNote,
          };
        })
      : norms;
    for (const w of row.words) {
      let bucket = charReadings.get(w);
      if (!bucket) {
        bucket = [];
        charReadings.set(w, bucket);
      }
      for (const r of annotatedNorms) {
        const existing = bucket.find((item) => item.ipa === r.ipa);
        if (!existing) {
          bucket.push({ ...r, ...(r.tags ? { tags: [...r.tags] } : {}) });
        } else {
          if (r.tags?.length) {
            const merged = [...(existing.tags ?? [])];
            for (const tag of r.tags) {
              if (!merged.includes(tag)) merged.push(tag);
            }
            existing.tags = merged;
          }
          if (r.gloss && !existing.gloss) {
            existing.gloss = r.gloss;
          }
        }
      }
    }
  }

  const expanded = new Map<string, McpDictReading[]>(charReadings);
  if (variantsMap && variantsMap.size > 0) {
    for (const [ch, listR] of charReadings.entries()) {
      if (Array.from(ch).length !== 1) continue;
      const vars = variantsMap.get(ch);
      if (!vars) continue;
      for (const v of vars) {
        if (v !== ch && Array.from(v).length === 1 && !expanded.has(v)) {
          expanded.set(v, listR);
        }
      }
    }
  }

  const entries: McpDictExportEntry[] = [];
  for (const [word, listR] of expanded.entries()) {
    const primary = listR[0];
    const alts = listR.slice(1).map((r) => r.ipa);
    const noteParts: string[] = primary.note ? [primary.note] : [];
    if (alts.length > 0) {
      noteParts.push(`又音：${alts.slice(0, 4).join(' / ')}`);
    }
    const hasAnyTag = listR.some((r) => (r.tags?.length ?? 0) > 0);
    const hasMultiGloss = listR.length > 1 && listR.some((r) => Boolean(r.gloss));
    const readings: McpDictExportReading[] | undefined =
      hasAnyTag || hasMultiGloss
        ? listR.map((r) => ({
            ipa: r.ipa,
            ...(r.tags?.length ? { tags: [...r.tags] } : {}),
            ...(r.gloss ? { note: r.gloss } : {}),
          }))
        : undefined;
    entries.push({
      word,
      ipa: primary.ipa,
      altIpas: alts,
      note: noteParts.join('；'),
      ...(readings ? { readings } : {}),
    });
  }

  return {
    probe,
    response: {
      ok: true,
      dialect: toPublicMeta(entries.length),
      totalRows: parsedRows.length,
      validCount: entries.length,
      skippedCount: skippedRows,
      cleanerVersion: MCPDICT_CLEANER_VERSION,
      entries,
    },
  };
}
