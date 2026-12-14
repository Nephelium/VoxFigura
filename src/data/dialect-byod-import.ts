import { readDialectTable } from './dialect-exchange';
import { fetchPublicHistoricalUrl, readXlsxRows } from './historical-import';
import { isDictionaryIpa, personalEntryForReading } from './pronunciation-dictionaries';
import type { UserLexiconEntry } from './user-lexicon';

export const DIALECT_BYOD_NOTICE =
  '本工具仅提供纯前端规则转换与格式解析，VoxFigura 零内置亦不代理转发任何第三方未开源或未纳入内置的方言 Rime/词表数据（如汉腔、邵东话、大埔客语、兴化平话或自定蜀拼扩表），与相关仓库作者及维护者无隶属关系。请确保您对自行导入的外部词表享有合法使用权，受版权或特殊协议约束的数据仅限本地学习与研究，切勿对外再分发（含简繁自动扩展副本）。';

export type DialectByodPreset =
  | 'shupin-sichuan'
  | 'hubehua-wuhan'
  | 'sautungva-xiang'
  | 'hakka-taibu'
  | 'hinghua-putian'
  | 'mcpdict-single-table'
  | 'raw-ipa-dialect';

export const DIALECT_BYOD_PRESETS: ReadonlyArray<{ value: DialectByodPreset; label: string }> = [
  { value: 'shupin-sichuan', label: '四川话 · 蜀拼记法转换（纯规则 · 零内置词表）' },
  { value: 'hubehua-wuhan', label: '武汉话 · 汉腔拼写转换（纯规则 · 零内置词表）' },
  { value: 'sautungva-xiang', label: '湘语 · 邵东/老湘语拼写转换（纯规则 · 零内置词表）' },
  { value: 'hakka-taibu', label: '客家话 · 台湾大埔客语拼音转换（纯规则 · 零内置词表）' },
  { value: 'hinghua-putian', label: '莆仙话 · 兴化平话字/拼音转换（纯规则 · 零内置词表）' },
  { value: 'mcpdict-single-table', label: '汉字音典单方言表（MCPDict TSV / XLSX · 纯规则 · 零内置）' },
  { value: 'raw-ipa-dialect', label: '原始 IPA 方言词表（仅做规范清洗）' },
];

const DIALECT_BYOD_SYMBOL_PATCH_STORAGE_KEY = 'vocalcut.dialectByodSymbolPatches.v1';

export interface DialectByodUnknownSymbolStat {
  symbol: string;
  count: number;
  sampleRaw: string;
}

export interface DialectByodPreviewRow {
  word: string;
  rawReading: string;
  ipa: string;
  altCount: number;
  note: string;
}

export interface DialectByodParseResult {
  presetUsed: DialectByodPreset;
  wordCol: number;
  readingCol: number;
  noteCol: number;
  rowsScanned: number;
  validReadings: number;
  skippedRows: number;
  expandedVariantChars: number;
  entries: UserLexiconEntry[];
  previewRows: DialectByodPreviewRow[];
  unknownSymbols: DialectByodUnknownSymbolStat[];
  externalNotice: string;
}

export function defaultAliasForDialectByodPreset(preset: DialectByodPreset): string {
  switch (preset) {
    case 'shupin-sichuan':
      return '四川话';
    case 'hubehua-wuhan':
      return '武汉话';
    case 'sautungva-xiang':
      return '邵东话';
    case 'hakka-taibu':
      return '大埔客语';
    case 'hinghua-putian':
      return '莆仙话';
    case 'mcpdict-single-table':
    case 'raw-ipa-dialect':
      return '';
  }
}

const CHAO_DIGIT_MAP: Readonly<Record<string, string>> = {
  '1': '˩',
  '2': '˨',
  '3': '˧',
  '4': '˦',
  '5': '˥',
};

const SUPERSCRIPT_CHAO_MAP: Readonly<Record<string, string>> = {
  '¹': '˩',
  '²': '˨',
  '³': '˧',
  '⁴': '˦',
  '⁵': '˥',
};

function digitsToChao(digits: string): string {
  let out = '';
  for (const ch of digits) {
    out += CHAO_DIGIT_MAP[ch] ?? ch;
  }
  return out;
}

function normalizeSuperscriptChao(text: string): string {
  return text.replace(/[¹²³⁴⁵]+/gu, (seq) =>
    [...seq].map((ch) => SUPERSCRIPT_CHAO_MAP[ch] ?? ch).join(''),
  );
}

function cleanupDialectIpa(ipa: string): string {
  let out = ipa
    .trim()
    .normalize('NFC')
    .replace(/g/gu, 'ɡ')
    .replace(/z[\u0329\u030d]/gu, 'ɿ')
    .replace(/ʐ[\u0329\u030d]/gu, 'ʅ')
    .replace(/([mnŋl])\u030d/gu, '$1\u0329')
    .replace(/ʔ̚/gu, 'ʔ');
  out = normalizeSuperscriptChao(out);
  return out;
}

function applyCustomPatches(raw: string, customSymbolMap?: Readonly<Record<string, string>>): string {
  if (!customSymbolMap) return raw;
  const entries = Object.entries(customSymbolMap)
    .filter(([k, v]) => k.length > 0 && v.length > 0)
    .sort((a, b) => b[0].length - a[0].length);
  let out = raw;
  for (const [src, target] of entries) {
    out = out.split(src).join(target);
  }
  return out;
}

function splitInitialAndFinal(
  body: string,
  initials: readonly string[],
): { initialKey: string; finalKey: string } {
  const sorted = [...initials].sort((a, b) => b.length - a.length);
  for (const ini of sorted) {
    if (body.startsWith(ini)) {
      return { initialKey: ini, finalKey: body.slice(ini.length) };
    }
  }
  return { initialKey: '', finalKey: body };
}

function extractTrailingChaoOrTone(
  rawToken: string,
  toneMap: Readonly<Record<string, string>>,
  letterToneMap?: Readonly<Record<string, string>>,
): { body: string; tone: string } {
  const s = rawToken.trim().toLowerCase();
  const chaoMatch = s.match(/^(.+?)([˥˦˧˨˩]+)$/u);
  if (chaoMatch) {
    return { body: chaoMatch[1], tone: chaoMatch[2] };
  }
  const numMatch = s.match(/^(.+?)(\d+)$/u);
  if (numMatch) {
    const [, body, rawDigits] = numMatch;
    if (toneMap[rawDigits]) {
      return { body, tone: toneMap[rawDigits] };
    }
    if (/^[1-5]{1,3}$/u.test(rawDigits)) {
      return { body, tone: digitsToChao(rawDigits) };
    }
    return { body, tone: '' };
  }
  if (letterToneMap) {
    for (const [suf, bar] of Object.entries(letterToneMap)) {
      if (s.length > suf.length + 1 && s.endsWith(suf)) {
        return { body: s.slice(0, -suf.length), tone: bar };
      }
    }
  }
  return { body: s, tone: '' };
}

// ===== 1. Sichuan Shupin =====
const SHUPIN_TONES: Readonly<Record<string, string>> = {
  '1': '˥˥',
  '2': '˨˩',
  '3': '˥˧',
  '4': '˨˩˧',
  '5': '˧˧',
  '0': '˧˧',
};
const SHUPIN_INITIALS: Readonly<Record<string, string>> = {
  zh: 't͡ʂ',
  ch: 't͡ʂʰ',
  sh: 'ʂ',
  ng: 'ŋ',
  ny: 'ȵ',
  b: 'p',
  p: 'pʰ',
  m: 'm',
  f: 'f',
  d: 't',
  t: 'tʰ',
  n: 'n',
  l: 'l',
  z: 't͡s',
  c: 't͡sʰ',
  s: 's',
  r: 'ʐ',
  j: 't͡ɕ',
  q: 't͡ɕʰ',
  x: 'ɕ',
  g: 'k',
  k: 'kʰ',
  h: 'x',
  v: 'v',
  w: '',
  y: '',
};
const SHUPIN_FINALS: Readonly<Record<string, string>> = {
  iang: 'iaŋ',
  uang: 'uaŋ',
  iong: 'yoŋ',
  ang: 'aŋ',
  eng: 'ən',
  ing: 'in',
  ong: 'oŋ',
  ian: 'iɛn',
  uan: 'uan',
  yan: 'yɛn',
  üan: 'yɛn',
  van: 'yɛn',
  uen: 'uən',
  un: 'uən',
  ün: 'yn',
  yn: 'yn',
  vn: 'yn',
  in: 'in',
  an: 'an',
  en: 'ən',
  iao: 'iau',
  uai: 'uai',
  uei: 'uei',
  ui: 'uei',
  iu: 'iəu',
  iou: 'iəu',
  ai: 'ai',
  ei: 'ei',
  ao: 'au',
  ou: 'əu',
  ia: 'ia',
  ua: 'ua',
  ie: 'iɛ',
  ue: 'uɛ',
  ye: 'yɛ',
  üe: 'yɛ',
  ve: 'yɛ',
  uo: 'uo',
  er: 'ɚ',
  a: 'a',
  o: 'o',
  e: 'ɤ',
  i: 'i',
  u: 'u',
  ü: 'y',
  v: 'y',
  y: 'y',
};

function convertShupinSyllable(raw: string): string | null {
  const { body: rawBody, tone } = extractTrailingChaoOrTone(raw, SHUPIN_TONES);
  const body = rawBody.replace(/v$/u, 'y');
  let ipaBody = '';
  if (body === 'er') {
    ipaBody = 'ɚ';
  } else if (body.startsWith('y')) {
    const rest = body.slice(1);
    const mapped =
      rest === 'u' ? 'y'
      : rest === 'e' ? 'iɛ'
      : rest === 'ue' ? 'yɛ'
      : rest === 'uan' ? 'yɛn'
      : rest === 'un' ? 'yn'
      : rest === 'ong' ? 'yoŋ'
      : rest.startsWith('u') ? (SHUPIN_FINALS[`y${rest.slice(1)}`] ?? `y${rest.slice(1)}`)
      : SHUPIN_FINALS[`i${rest}`] ?? (rest === 'i' ? 'i' : SHUPIN_FINALS[rest]);
    if (!mapped) return null;
    ipaBody = mapped;
  } else if (body.startsWith('w')) {
    const rest = body.slice(1);
    const mapped = rest === 'u' ? 'u' : SHUPIN_FINALS[`u${rest}`] ?? SHUPIN_FINALS[rest];
    if (!mapped) return null;
    ipaBody = mapped;
  } else {
    const { initialKey, finalKey } = splitInitialAndFinal(body, Object.keys(SHUPIN_INITIALS));
    const iniIpa = initialKey ? SHUPIN_INITIALS[initialKey] : '';
    let finKey = finalKey;
    if ((initialKey === 'j' || initialKey === 'q' || initialKey === 'x') && finKey.startsWith('u')) {
      finKey = `y${finKey.slice(1)}`;
    }
    let finIpa: string | undefined;
    if (finKey === 'i' && (initialKey === 'z' || initialKey === 'c' || initialKey === 's')) {
      finIpa = 'ɿ';
    } else if (finKey === 'i' && (initialKey === 'zh' || initialKey === 'ch' || initialKey === 'sh' || initialKey === 'r')) {
      finIpa = 'ʅ';
    } else if (finKey === '' && initialKey === 'ng') {
      finIpa = '';
      return cleanupDialectIpa(`ŋ̩${tone}`);
    } else if (finKey === '' && (initialKey === 'm' || initialKey === 'n')) {
      return cleanupDialectIpa(`${initialKey}\u0329${tone}`);
    } else {
      finIpa = SHUPIN_FINALS[finKey];
    }
    if (!finIpa) return null;
    ipaBody = `${iniIpa}${finIpa}`;
  }
  const out = cleanupDialectIpa(`${ipaBody}${tone}`);
  return isDictionaryIpa(out) ? out : null;
}

// ===== 2. Wuhan Hubehua =====
const WUHAN_TONES: Readonly<Record<string, string>> = {
  '1': '˥˥',
  '2': '˨˩˧',
  '3': '˦˨',
  '4': '˧˥',
  '5': '˧˧',
  '0': '˧˧',
};
const WUHAN_INITIALS: Readonly<Record<string, string>> = {
  ...SHUPIN_INITIALS,
  z: 't͡s',
  c: 't͡sʰ',
  s: 's',
};
const WUHAN_FINALS: Readonly<Record<string, string>> = {
  ...SHUPIN_FINALS,
  eng: 'ən',
  ing: 'in',
  en: 'ən',
  in: 'in',
  ong: 'oŋ',
  iong: 'yoŋ',
};

function convertWuhanSyllable(raw: string): string | null {
  const { body, tone } = extractTrailingChaoOrTone(raw, WUHAN_TONES);
  let ipaBody = '';
  if (body === 'er') {
    ipaBody = 'ɚ';
  } else if (body.startsWith('y')) {
    const rest = body.slice(1);
    const mapped =
      rest === 'u' ? 'y'
      : rest === 'e' ? 'iɛ'
      : rest === 'ue' ? 'yɛ'
      : rest === 'uan' ? 'yɛn'
      : rest === 'un' ? 'yn'
      : rest === 'ong' ? 'yoŋ'
      : rest === 'ing' ? 'in'
      : WUHAN_FINALS[`i${rest}`] ?? (rest === 'i' ? 'i' : WUHAN_FINALS[rest]);
    if (!mapped) return null;
    ipaBody = mapped;
  } else if (body.startsWith('w')) {
    const rest = body.slice(1);
    const mapped = rest === 'u' ? 'u' : WUHAN_FINALS[`u${rest}`] ?? WUHAN_FINALS[rest];
    if (!mapped) return null;
    ipaBody = mapped;
  } else {
    const { initialKey, finalKey } = splitInitialAndFinal(body, Object.keys(WUHAN_INITIALS));
    const iniIpa = initialKey ? WUHAN_INITIALS[initialKey] : '';
    let finKey = finalKey;
    if ((initialKey === 'j' || initialKey === 'q' || initialKey === 'x') && finKey.startsWith('u')) {
      finKey = `y${finKey.slice(1)}`;
    }
    let finIpa: string | undefined;
    if (finKey === 'i' && (initialKey === 'z' || initialKey === 'c' || initialKey === 's')) {
      finIpa = 'ɿ';
    } else if (finKey === 'i' && (initialKey === 'zh' || initialKey === 'ch' || initialKey === 'sh' || initialKey === 'r')) {
      finIpa = 'ʅ';
    } else if (finKey === '' && initialKey === 'ng') {
      return cleanupDialectIpa(`ŋ̩${tone}`);
    } else if (finKey === '' && (initialKey === 'm' || initialKey === 'n')) {
      return cleanupDialectIpa(`${initialKey}\u0329${tone}`);
    } else {
      finIpa = WUHAN_FINALS[finKey];
    }
    if (!finIpa) return null;
    ipaBody = `${iniIpa}${finIpa}`;
  }
  const out = cleanupDialectIpa(`${ipaBody}${tone}`);
  return isDictionaryIpa(out) ? out : null;
}

// ===== 3. Sautungva (Old Xiang / Shaodong) =====
const SAUTUNG_TONES: Readonly<Record<string, string>> = {
  '1': '˥˥',
  '2': '˩˧',
  '3': '˦˨',
  '4': '˧˥',
  '5': '˨˦',
  '6': '˧˧',
  '7': '˧˧',
  '8': '˧˧',
};
const SAUTUNG_INITIALS: Readonly<Record<string, string>> = {
  tsh: 't͡sʰ',
  tch: 't͡ɕʰ',
  dz: 'd͡z',
  dj: 'd͡ʑ',
  ph: 'pʰ',
  th: 'tʰ',
  kh: 'kʰ',
  ts: 't͡s',
  tc: 't͡ɕ',
  sh: 'ɕ',
  zh: 't͡ʂ',
  ch: 't͡ʂʰ',
  ng: 'ŋ',
  ny: 'ȵ',
  gn: 'ȵ',
  gh: 'ɣ',
  hh: 'ɦ',
  b: 'b',
  d: 'd',
  g: 'ɡ',
  p: 'p',
  t: 't',
  k: 'k',
  m: 'm',
  n: 'n',
  l: 'l',
  f: 'f',
  v: 'v',
  s: 's',
  z: 'z',
  x: 'ɕ',
  j: 't͡ɕ',
  q: 't͡ɕʰ',
  c: 't͡sʰ',
  h: 'x',
  y: 'j',
  w: 'w',
};
const SAUTUNG_FINALS: Readonly<Record<string, string>> = {
  iang: 'iaŋ',
  uang: 'uaŋ',
  iong: 'ioŋ',
  iau: 'iau',
  uai: 'uai',
  ang: 'aŋ',
  eng: 'əŋ',
  ing: 'iŋ',
  ong: 'oŋ',
  ung: 'uŋ',
  ian: 'iɛn',
  uan: 'uan',
  an: 'an',
  en: 'ən',
  in: 'in',
  on: 'on',
  un: 'un',
  yn: 'yn',
  ai: 'ai',
  ei: 'ei',
  au: 'au',
  ao: 'au',
  eu: 'əu',
  ou: 'əu',
  ia: 'ia',
  ie: 'iɛ',
  io: 'io',
  iu: 'iu',
  ua: 'ua',
  ue: 'uɛ',
  ui: 'ui',
  uo: 'uo',
  eo: 'əu',
  a: 'a',
  o: 'o',
  e: 'ɤ',
  i: 'i',
  u: 'u',
  y: 'y',
  ü: 'y',
};

function convertSautungSyllable(raw: string): string | null {
  const { body, tone } = extractTrailingChaoOrTone(raw, SAUTUNG_TONES);
  const { initialKey, finalKey } = splitInitialAndFinal(body, Object.keys(SAUTUNG_INITIALS));
  const iniIpa = initialKey ? SAUTUNG_INITIALS[initialKey] : '';
  if (!finalKey && (initialKey === 'ng' || initialKey === 'm' || initialKey === 'n')) {
    const syl = initialKey === 'ng' ? 'ŋ̩' : `${initialKey}\u0329`;
    return cleanupDialectIpa(`${syl}${tone}`);
  }
  let finIpa: string | undefined;
  if (finalKey === 'i' && ['z', 'c', 's', 'ts', 'tsh', 'dz'].includes(initialKey)) {
    finIpa = 'ɿ';
  } else {
    finIpa = SAUTUNG_FINALS[finalKey];
  }
  if (!finIpa) return null;
  const out = cleanupDialectIpa(`${iniIpa}${finIpa}${tone}`);
  return isDictionaryIpa(out) ? out : null;
}

// ===== 4. Taiwan Dabu Hakka =====
const TAIBU_TONES: Readonly<Record<string, string>> = {
  '1': '˧˧',
  '2': '˩˩˧',
  '3': '˧˩',
  '4': '˥˧',
  '5': '˨˩',
  '6': '˥˦',
};
const TAIBU_LETTER_TONES: Readonly<Record<string, string>> = {
  z: '˧˧',
  v: '˩˩˧',
  s: '˥˧',
  f: '˨˩',
  x: '˧˩',
};
const TAIBU_INITIALS: Readonly<Record<string, string>> = {
  zh: 't͡ʃ',
  ch: 't͡ʃʰ',
  sh: 'ʃ',
  rh: 'ʒ',
  ng: 'ŋ',
  b: 'p',
  p: 'pʰ',
  m: 'm',
  f: 'f',
  v: 'v',
  d: 't',
  t: 'tʰ',
  n: 'n',
  l: 'l',
  z: 't͡s',
  c: 't͡sʰ',
  s: 's',
  j: 't͡ɕ',
  q: 't͡ɕʰ',
  x: 'ɕ',
  g: 'k',
  k: 'kʰ',
  h: 'h',
};
const TAIBU_FINALS: Readonly<Record<string, string>> = {
  iang: 'iaŋ',
  uang: 'uaŋ',
  iong: 'ioŋ',
  ung: 'uŋ',
  ang: 'aŋ',
  eng: 'eŋ',
  ong: 'oŋ',
  iam: 'iam',
  ian: 'ien',
  ien: 'ien',
  uan: 'uan',
  uen: 'uen',
  iung: 'iuŋ',
  iap: 'iap̚',
  iat: 'iat̚',
  iet: 'iet̚',
  iak: 'iak̚',
  iok: 'iok̚',
  iuk: 'iuk̚',
  uat: 'uat̚',
  uak: 'uak̚',
  am: 'am',
  em: 'em',
  im: 'im',
  an: 'an',
  en: 'en',
  in: 'in',
  on: 'on',
  un: 'un',
  ap: 'ap̚',
  ep: 'ep̚',
  ip: 'ip̚',
  op: 'op̚',
  at: 'at̚',
  et: 'et̚',
  it: 'it̚',
  ot: 'ot̚',
  ut: 'ut̚',
  ak: 'ak̚',
  ek: 'ek̚',
  ik: 'ik̚',
  ok: 'ok̚',
  uk: 'uk̚',
  iau: 'iau',
  iou: 'iou',
  uai: 'uai',
  ai: 'ai',
  oi: 'oi',
  ui: 'ui',
  au: 'au',
  eu: 'eu',
  iu: 'iu',
  ia: 'ia',
  ie: 'ie',
  io: 'io',
  ua: 'ua',
  ue: 'ue',
  uo: 'uo',
  ii: 'ɿ',
  a: 'a',
  e: 'e',
  i: 'i',
  o: 'o',
  u: 'u',
};

function convertTaibuSyllable(raw: string): string | null {
  const { body, tone } = extractTrailingChaoOrTone(raw, TAIBU_TONES, TAIBU_LETTER_TONES);
  const { initialKey, finalKey } = splitInitialAndFinal(body, Object.keys(TAIBU_INITIALS));
  const iniIpa = initialKey ? TAIBU_INITIALS[initialKey] : '';
  if (!finalKey && (initialKey === 'ng' || initialKey === 'm' || initialKey === 'n')) {
    const syl = initialKey === 'ng' ? 'ŋ̩' : `${initialKey}\u0329`;
    return cleanupDialectIpa(`${syl}${tone}`);
  }
  let finIpa: string | undefined;
  if (finalKey === 'ii' && (initialKey === 'zh' || initialKey === 'ch' || initialKey === 'sh' || initialKey === 'rh')) {
    finIpa = 'ʅ';
  } else {
    finIpa = TAIBU_FINALS[finalKey];
  }
  if (!finIpa) return null;
  const out = cleanupDialectIpa(`${iniIpa}${finIpa}${tone}`);
  return isDictionaryIpa(out) ? out : null;
}

// ===== 5. Hinghua / Putian =====
const HINGHUA_TONES: Readonly<Record<string, string>> = {
  '1': '˥˧˧',
  '2': '˩˧',
  '3': '˦˥˧',
  '4': '˦˨',
  '5': '˩˩',
  '6': '˨˩',
  '7': '˦',
  '8': '˦',
};
const HINGHUA_INITIALS: Readonly<Record<string, string>> = {
  hl: 'ɬ',
  lh: 'ɬ',
  ng: 'ŋ',
  b: 'p',
  p: 'pʰ',
  m: 'm',
  d: 't',
  t: 'tʰ',
  n: 'n',
  l: 'l',
  g: 'k',
  k: 'kʰ',
  h: 'h',
  z: 't͡s',
  c: 't͡sʰ',
  s: 's',
};
const HINGHUA_FINALS: Readonly<Record<string, string>> = {
  iang: 'iaŋ',
  uang: 'uaŋ',
  iong: 'ioŋ',
  iauh: 'iauʔ',
  ang: 'aŋ',
  eng: 'eŋ',
  ing: 'iŋ',
  ong: 'oŋ',
  ung: 'uŋ',
  yng: 'yŋ',
  eong: 'øŋ',
  iau: 'iau',
  uai: 'uai',
  eoh: 'øʔ',
  oeh: 'øʔ',
  iah: 'iaʔ',
  ieh: 'ieʔ',
  ioh: 'ioʔ',
  iuh: 'iuʔ',
  uah: 'uaʔ',
  ueh: 'ueʔ',
  uoh: 'uoʔ',
  uih: 'uiʔ',
  ah: 'aʔ',
  eh: 'eʔ',
  ih: 'iʔ',
  oh: 'oʔ',
  uh: 'uʔ',
  yh: 'yʔ',
  ai: 'ai',
  au: 'au',
  oi: 'oi',
  ou: 'ou',
  eo: 'ø',
  oe: 'ø',
  ia: 'ia',
  ie: 'ie',
  io: 'io',
  iu: 'iu',
  ua: 'ua',
  ue: 'ue',
  uo: 'uo',
  ui: 'ui',
  yo: 'yo',
  a: 'a',
  e: 'e',
  i: 'i',
  o: 'o',
  u: 'u',
  y: 'y',
  ü: 'y',
};

function convertHinghuaSyllable(raw: string): string | null {
  const { body, tone } = extractTrailingChaoOrTone(raw, HINGHUA_TONES);
  const { initialKey, finalKey } = splitInitialAndFinal(body, Object.keys(HINGHUA_INITIALS));
  const iniIpa = initialKey ? HINGHUA_INITIALS[initialKey] : '';
  if (!finalKey && (initialKey === 'ng' || initialKey === 'm' || initialKey === 'n')) {
    const syl = initialKey === 'ng' ? 'ŋ̩' : `${initialKey}\u0329`;
    return cleanupDialectIpa(`${syl}${tone}`);
  }
  const finIpa = HINGHUA_FINALS[finalKey];
  if (!finIpa) return null;
  const out = cleanupDialectIpa(`${iniIpa}${finIpa}${tone}`);
  return isDictionaryIpa(out) ? out : null;
}

// ===== 6. MCPDict Single-Dialect Cell Cleaner & Raw IPA Dialect Cleanup =====
const MCPDICT_SUPER_DIGITS: Readonly<Record<string, string>> = {
  '¹': '1',
  '²': '2',
  '³': '3',
  '⁴': '4',
  '⁵': '5',
};

export function convertMcpDictSingleTableCell(raw: string): string | null {
  let body = (raw || '').trim();
  if (!body || body === '□' || body === '-' || body === '—' || body === '/') return null;

  // 1. Normalize fullwidth BaiSha/Yindian punctuation & strip * / ~
  body = body
    .replace(/．/gu, '.')
    .replace(/－/gu, '-')
    .replace(/（/gu, '(')
    .replace(/）/gu, ')')
    .replace(/［/gu, '[')
    .replace(/］/gu, ']')
    .replace(/〈/gu, '<')
    .replace(/〉/gu, '>')
    .replace(/\{[^}]*\}|\([^)]*\)|\[[^\]]*\]/gu, '')
    .replace(/[*~]/gu, '')
    .trim();

  // 2. Strip trailing MCPDict variant markers (`= \ / + * ? @ -`)
  body = body.replace(/[=\\/+*?@-]+$/u, '').trim();
  if (!body) return null;

  // 3. Normalize superscript digits then extract trailing Chao tone digits (1..6, 0)
  body = body.replace(/[¹²³⁴⁵]+/gu, (seq) => [...seq].map((c) => MCPDICT_SUPER_DIGITS[c] ?? c).join(''));
  let tone = '';
  const chaoTail = body.match(/([˩˨˧˦˥⁰]+)$/u);
  if (chaoTail) {
    tone = chaoTail[1];
    body = body.slice(0, -tone.length);
  } else {
    const digitTail = body.match(/(\d+[a-z]?)$/iu);
    if (digitTail) {
      const digits = digitTail[1].toLowerCase();
      if (/^[1-6]{1,4}$/u.test(digits)) {
        tone = [...digits].map((d) => (d === '6' ? '˥' : (CHAO_DIGIT_MAP[d] ?? d))).join('');
        body = body.slice(0, -digits.length);
      } else if (digits === '0') {
        tone = '⁰';
        body = body.slice(0, -1);
      } else {
        return null;
      }
    }
  }

  // 4. Sinological symbols, Wu murmured `ɦ -> ʱ`, unregistered superscript fricatives, unreleased finals
  body = body
    .replace(/g/gu, 'ɡ')
    .replace(/ʻ/gu, 'ʰ')
    .replace(/([pbtdʈɖcɟkɡqɢʦʣʧʤʨʥ])['ʼ]/gu, '$1ʰ')
    .replace(/z[\u0329\u030d]/gu, 'ɿ')
    .replace(/ʐ[\u0329\u030d]/gu, 'ʅ')
    .replace(/([mnŋlv])\u030d/gu, '$1\u0329')
    .replace(/([pbtdʈɖcɟkɡqɢʦʣʧʤʨʥ]|d͡?[zʑʐʒ]|t͡?[sɕʂʃ])ɦ/gu, '$1ʱ')
    .replace(/[ᶻᵛᶾᶡᶽˢᶿˣᶠᶴᶹ]/gu, '')
    .replace(/([ptk])$/u, '$1̚')
    .replace(/ʔ̚/gu, 'ʔ');

  const out = cleanupDialectIpa(`${body}${tone}`);
  if (!out || /[0-9]/u.test(out)) return null;
  return isDictionaryIpa(out) ? out : null;
}

function convertRawIpaDialectSyllable(raw: string): string | null {
  let s = raw.trim().replace(/^[*\/[\]()]+|[\]/()]+$/gu, '');
  if (!s) return null;
  s = s.replace(/\d+$/u, (d) => (/^[1-5]{1,3}$/u.test(d) ? digitsToChao(d) : d));
  s = cleanupDialectIpa(s);
  return isDictionaryIpa(s) ? s : null;
}

export function convertDialectByodSyllable(
  token: string,
  preset: DialectByodPreset,
  customSymbolMap?: Readonly<Record<string, string>>,
): string | null {
  const patched = applyCustomPatches(token.trim(), customSymbolMap);
  if (!patched) return null;
  switch (preset) {
    case 'shupin-sichuan':
      return convertShupinSyllable(patched);
    case 'hubehua-wuhan':
      return convertWuhanSyllable(patched);
    case 'sautungva-xiang':
      return convertSautungSyllable(patched);
    case 'hakka-taibu':
      return convertTaibuSyllable(patched);
    case 'hinghua-putian':
      return convertHinghuaSyllable(patched);
    case 'mcpdict-single-table':
      return convertMcpDictSingleTableCell(patched);
    case 'raw-ipa-dialect':
      return convertRawIpaDialectSyllable(patched);
  }
}

/**
 * Convert a single or multi-syllable dialect reading string (space/hyphen separated syllables)
 * into clean space-separated VoxFigura IPA syllables.
 */
export function convertDialectByodPhrase(
  rawPhrase: string,
  preset: DialectByodPreset,
  customSymbolMap?: Readonly<Record<string, string>>,
): string | null {
  const cleaned = rawPhrase.trim().replace(/^["'`“”‘’]+|["'`“”‘’]+$/gu, '');
  if (!cleaned) return null;
  if (preset === 'mcpdict-single-table') {
    if (!/\s/u.test(cleaned)) {
      return convertMcpDictSingleTableCell(applyCustomPatches(cleaned, customSymbolMap));
    }
  }
  if (preset === 'raw-ipa-dialect' && !/[1-5]/u.test(cleaned)) {
    const parts = cleaned.split(/\s+/u).map((p) => convertRawIpaDialectSyllable(applyCustomPatches(p, customSymbolMap)));
    if (parts.length > 0 && parts.every((p): p is string => Boolean(p))) {
      return parts.join(' ');
    }
    return null;
  }
  const tokens = cleaned
    .split(/[\s\-]+/u)
    .map((t) => t.trim())
    .filter(Boolean);
  if (!tokens.length) return null;
  const converted: string[] = [];
  for (const tok of tokens) {
    const ipa = convertDialectByodSyllable(tok, preset, customSymbolMap);
    if (!ipa) return null;
    converted.push(ipa);
  }
  return converted.join(' ');
}

/**
 * Extract `#` header comments (author, copyright, license) and YAML `name` from a Rime `.dict.yaml`
 * header block before `...`, so BYOD imports always preserve upstream notice metadata locally.
 */
export function extractRimeHeaderNotice(raw: string): { headerNotice?: string; rimeName?: string } {
  const lines = raw.replace(/^\uFEFF/u, '').split(/\r?\n/u).slice(0, 80);
  const comments: string[] = [];
  let rimeName: string | undefined;
  let inYaml = false;

  for (const line of lines) {
    const trimmed = line.trim();
    if (trimmed === '...') break;
    if (trimmed === '---') {
      inYaml = true;
      continue;
    }
    if (trimmed.startsWith('#')) {
      const txt = trimmed.replace(/^#+\s*/u, '').trim();
      if (txt && !/^rime dictionary$/iu.test(txt) && comments.length < 4) {
        comments.push(txt);
      }
      continue;
    }
    if (inYaml && /^name\s*:/iu.test(trimmed)) {
      rimeName = trimmed.replace(/^name\s*:\s*/iu, '').replace(/^['"]|['"]$/gu, '').trim();
    }
  }
  const combined = comments.join('；').slice(0, 300).trim();
  return {
    ...(combined ? { headerNotice: combined } : {}),
    ...(rimeName ? { rimeName } : {}),
  };
}

/**
 * Conservatively detect whether an imported Rime dictionary or TSV table belongs to one of the
 * Tier 3 clean-room dialect romanization presets. Returns `null` for unknown or historical OC tables.
 */
export function detectDialectByodPreset(
  fileName: string,
  sampleTokens: readonly string[],
  rimeName?: string,
): DialectByodPreset | null {
  const hint = `${fileName} ${rimeName ?? ''}`.toLowerCase();
  if (/mcpdict|音典|漢字音典|汉字音典/.test(hint)) return 'mcpdict-single-table';
  if (/shupin|sichuan|chengdu|蜀拼|四川|成都/.test(hint)) return 'shupin-sichuan';
  if (/wuhan|hubehua|hubei|hanqiang|武汉|漢腔|汉腔|湖北/.test(hint)) return 'hubehua-wuhan';
  if (/sautung|shaodong|xiang|邵东|邵東|湘/.test(hint)) return 'sautungva-xiang';
  if (/taibu|dabu|hakka|大埔|客/.test(hint)) return 'hakka-taibu';
  if (/hinghua|putian|puxian|xinghua|莆仙|莆田|興化|兴化/.test(hint)) return 'hinghua-putian';

  const joined = sampleTokens.slice(0, 80).join(' ');
  // Never hijack Baxter-Sagart / Zhengzhang / Starostin historical OC notations
  if (/[*ˤɢᴀƛλǟčšžʕ]/u.test(joined)) return null;
  if (/^[a-zü]+(?:\d{1,2}|[zvsfx])$/iu.test(sampleTokens[0] ?? '')) {
    if (sampleTokens.some((tok) => /[bpdtkg]h\d/iu.test(tok) || /\bd[zj]\w*\d/iu.test(tok))) {
      return 'sautungva-xiang';
    }
    if (sampleTokens.some((tok) => /\bhl|\beo\b|h\d/iu.test(tok) && !/[zc]h/.test(tok))) {
      return 'hinghua-putian';
    }
  }
  return null;
}

function collectDialectOffendingTokens(rawPhrase: string, preset: DialectByodPreset): string[] {
  const tokens = rawPhrase.trim().split(/[\s\-]+/u).filter(Boolean);
  const bad: string[] = [];
  for (const tok of tokens) {
    if (!convertDialectByodSyllable(tok, preset)) {
      bad.push(tok.slice(0, 12));
    }
  }
  return [...new Set(bad)].slice(0, 3);
}

export interface ParseDialectByodOptions {
  preset: DialectByodPreset;
  wordCol?: number;
  readingCol?: number;
  noteCol?: number;
  hasHeader?: boolean;
  customSymbolMap?: Readonly<Record<string, string>>;
  expandTradVariants?: boolean;
  tradToVariants?: ReadonlyMap<string, readonly string[]>;
  detectedLicense?: string;
}

export function parseDialectByodTable(
  rows: readonly (readonly string[])[],
  options: ParseDialectByodOptions,
): DialectByodParseResult {
  if (!rows.length) {
    throw new Error('词表为空，未读取到任何方言条目。');
  }
  const hasHeader = options.hasHeader ?? false;
  const wordCol = options.wordCol ?? 0;
  const readingCol = options.readingCol ?? 1;
  const noteCol = options.noteCol ?? (rows[0].length > 2 ? 2 : -1);
  const startIdx = hasHeader ? 1 : 0;

  let rowsScanned = 0;
  let validReadings = 0;
  let skippedRows = 0;
  const unknownCounts = new Map<string, { count: number; sampleRaw: string }>();
  const byWord = new Map<string, { word: string; rawReadings: string[]; ipas: string[]; noteParts: string[] }>();

  for (let i = startIdx; i < rows.length; i++) {
    const row = rows[i];
    const word = (row[wordCol] ?? '').trim().normalize('NFC');
    const rawReading = (row[readingCol] ?? '').trim();
    if (!word || !rawReading) {
      skippedRows++;
      continue;
    }
    rowsScanned++;

    const candidates = rawReading
      .split(/[,;/\n]+/u)
      .map((s) => s.trim())
      .filter(Boolean);
    const converted: string[] = [];
    for (const candidate of candidates) {
      const ipa = convertDialectByodPhrase(candidate, options.preset, options.customSymbolMap);
      if (ipa) {
        if (!converted.includes(ipa)) converted.push(ipa);
      } else {
        for (const sym of collectDialectOffendingTokens(applyCustomPatches(candidate, options.customSymbolMap), options.preset)) {
          const prev = unknownCounts.get(sym);
          if (prev) prev.count += 1;
          else unknownCounts.set(sym, { count: 1, sampleRaw: candidate });
        }
      }
    }

    if (!converted.length) {
      skippedRows++;
      continue;
    }

    const rowNote = noteCol >= 0 ? (row[noteCol] ?? '').trim() : '';
    const existing = byWord.get(word);
    if (!existing) {
      byWord.set(word, {
        word,
        rawReadings: [rawReading],
        ipas: converted,
        noteParts: rowNote && !/^\d+$/u.test(rowNote) ? [rowNote] : [],
      });
    } else {
      if (!existing.rawReadings.includes(rawReading)) existing.rawReadings.push(rawReading);
      for (const ipa of converted) {
        if (!existing.ipas.includes(ipa)) existing.ipas.push(ipa);
      }
      if (rowNote && !/^\d+$/u.test(rowNote) && !existing.noteParts.includes(rowNote) && existing.noteParts.length < 3) {
        existing.noteParts.push(rowNote);
      }
    }
    validReadings += converted.length;
  }

  // Optional one-way Traditional -> Simplified expansion (never overwrites explicit headwords)
  const variantBuckets = new Map<string, { sources: Set<string>; ipas: string[]; noteParts: string[] }>();
  if (options.expandTradVariants && options.tradToVariants) {
    for (const item of byWord.values()) {
      const targets = options.tradToVariants.get(item.word);
      if (!targets?.length) continue;
      for (const variant of targets) {
        if (byWord.has(variant)) continue;
        let bucket = variantBuckets.get(variant);
        if (!bucket) {
          bucket = { sources: new Set(), ipas: [], noteParts: [] };
          variantBuckets.set(variant, bucket);
        }
        bucket.sources.add(item.word);
        for (const ipa of item.ipas) {
          if (!bucket.ipas.includes(ipa)) bucket.ipas.push(ipa);
        }
        const detail = `源: ${item.rawReadings.slice(0, 2).join('/')}`;
        if (!bucket.noteParts.includes(detail) && bucket.noteParts.length < 2) {
          bucket.noteParts.push(detail);
        }
      }
    }
  }

  const entries: UserLexiconEntry[] = [];
  const previewRows: DialectByodPreviewRow[] = [];

  for (const item of byWord.values()) {
    const primaryIpa = item.ipas[0];
    const altIpas = item.ipas.slice(1);
    const noteParts: string[] = [];
    if (altIpas.length) noteParts.push(`多音(${altIpas.length + 1})：${item.ipas.join(' / ')}`);
    if (item.noteParts.length) noteParts.push(item.noteParts.join(' · '));
    noteParts.push(`原式: ${item.rawReadings.join(' / ')}`);
    const note = noteParts.join(' · ');

    const entry = personalEntryForReading(item.word, 'ipa', primaryIpa, {}, undefined, note, altIpas);
    if (!entry) continue;
    entries.push(entry);
    if (previewRows.length < 10) {
      previewRows.push({
        word: item.word,
        rawReading: item.rawReadings.join(' / '),
        ipa: primaryIpa,
        altCount: item.ipas.length,
        note,
      });
    }
  }

  let expandedVariantChars = 0;
  for (const [variant, bucket] of variantBuckets.entries()) {
    if (!bucket.ipas.length) continue;
    const primaryIpa = bucket.ipas[0];
    const altIpas = bucket.ipas.slice(1);
    const srcLabel = [...bucket.sources].join('/');
    const note = [
      `由繁「${srcLabel}」自动扩展`,
      altIpas.length ? `多音(${bucket.ipas.length})：${bucket.ipas.join(' / ')}` : '',
      ...bucket.noteParts,
    ]
      .filter(Boolean)
      .join(' · ');
    const entry = personalEntryForReading(variant, 'ipa', primaryIpa, {}, undefined, note, altIpas);
    if (!entry) continue;
    entries.push(entry);
    expandedVariantChars++;
  }

  const unknownSymbols: DialectByodUnknownSymbolStat[] = [...unknownCounts.entries()]
    .map(([symbol, info]) => ({ symbol, count: info.count, sampleRaw: info.sampleRaw }))
    .sort((a, b) => b.count - a.count)
    .slice(0, 24);

  const externalNotice = options.detectedLicense
    ? `检测到上游注释/来源声明：${options.detectedLicense}\n${DIALECT_BYOD_NOTICE}`
    : DIALECT_BYOD_NOTICE;

  return {
    presetUsed: options.preset,
    wordCol,
    readingCol,
    noteCol,
    rowsScanned,
    validReadings,
    skippedRows,
    expandedVariantChars,
    entries,
    previewRows,
    unknownSymbols,
    externalNotice,
  };
}

export function loadSavedDialectSymbolPatches(): Record<string, string> {
  if (typeof localStorage === 'undefined') return {};
  try {
    const raw = localStorage.getItem(DIALECT_BYOD_SYMBOL_PATCH_STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
    const clean: Record<string, string> = {};
    for (const [k, v] of Object.entries(parsed as Record<string, unknown>)) {
      if (k === '__proto__' || k === 'constructor' || k === 'prototype') continue;
      if (typeof v === 'string' && k.length > 0 && v.length > 0) clean[k] = v;
    }
    return clean;
  } catch {
    return {};
  }
}

export function saveDialectSymbolPatches(patches: Readonly<Record<string, string>>): void {
  if (typeof localStorage === 'undefined') return;
  try {
    const clean: Record<string, string> = {};
    for (const [k, v] of Object.entries(patches)) {
      if (k && v && k !== '__proto__' && k !== 'constructor' && k !== 'prototype') {
        clean[k] = v;
      }
    }
    localStorage.setItem(DIALECT_BYOD_SYMBOL_PATCH_STORAGE_KEY, JSON.stringify(clean));
  } catch {
    // Ignore storage quota errors
  }
}

export { fetchPublicHistoricalUrl, readDialectTable, readXlsxRows };
