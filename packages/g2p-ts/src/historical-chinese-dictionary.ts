/**
 * Offline Historical Chinese 21-scheme chronological phonological dictionaries:
 *   Old Chinese & Later Han (char-table shards, CC BY 4.0 / CC0 + Apache-2.0 rule-derived):
 *     - `pboc`          : PBOC（基於文獻的上古漢語, Qwert-ly/xtext）
 *     - `sagart2019-oc` : 沙加爾等核心詞 (Sagart et al. 2019 PNAS / lexibank/sagartst, CC BY 4.0)
 *     - `schuessler-oc` : 許思萊最小上古音 (OCM, Lexibank/CLDF)
 *     - `wangli-oc`     : 王力上古擬音（規則推導）
 *     - `lifangkuei-oc` : 李方桂上古擬音（規則推導）
 *     - `zhengzhang-oc` : 鄭張尚芳上古擬音（規則推導）
 *     - `schuessler-lhan`: 許思萊東漢後漢音 (LHan, Lexibank/CLDF)
 *   Middle Chinese (Qieyun / Guangyun, CC0 / MIT):
 *     - `unt`, `msoeg`, `polyhedron`, `polyhedron-2014`, `zhengzhang`, `panwuyun`, `wangli`, `karlgren`
 *   Post-Qieyun Historical Extrapolations (MIT, nk2028/tshet-uinh-examples):
 *     - `high-tang`, `mid-tang`, `n-song`, `mongol`, `zhongyuan`, `onp`
 *
 * Works in both browser (fetch + magic-byte checked DecompressionStream) and Node/Vitest (fs + zlib).
 */

import { zhScriptFallbackChars, zhScriptFallbackWords } from './zh-fold.ts';

export type HistoricalChineseSchemeId =
  | 'pboc'
  | 'sagart2019-oc'
  | 'schuessler-oc'
  | 'wangli-oc'
  | 'lifangkuei-oc'
  | 'zhengzhang-oc'
  | 'schuessler-lhan'
  | 'unt'
  | 'msoeg'
  | 'polyhedron'
  | 'polyhedron-2014'
  | 'zhengzhang'
  | 'panwuyun'
  | 'wangli'
  | 'karlgren'
  | 'high-tang'
  | 'mid-tang'
  | 'n-song'
  | 'mongol'
  | 'zhongyuan'
  | 'onp';

export type HistoricalStorageKind = 'qieyun' | 'char-table';

export interface HistoricalChineseSchemeMeta {
  readonly id: HistoricalChineseSchemeId;
  readonly dictId: string;
  readonly name: string;
  readonly shortLabel: string;
  readonly description: string;
  readonly defaultAliases: readonly string[];
  readonly storageKind: HistoricalStorageKind;
}

export const HISTORICAL_CHINESE_SCHEMES: readonly HistoricalChineseSchemeMeta[] = [
  {
    id: 'pboc',
    dictId: 'builtin:ltc-pboc',
    name: '上古汉语 · Nulll (PBOC 拟音)',
    shortLabel: 'Nulll PBOC',
    description: 'Nulll (PBOC / Philology-Based Old Chinese) v26.11.21，CC BY 4.0（经音标规范化、繁简扩编与古典主音重排；保留 -ʔ/-h/-s 音段尾，ˤ 表舌根后缩 RTR，介音/韵尾 r 与暂记 ia 忠实原标）',
    defaultAliases: ['上古', 'nulll', 'pboc'],
    storageKind: 'char-table',
  },
  {
    id: 'sagart2019-oc',
    dictId: 'builtin:ltc-sagart2019-oc',
    name: '上古汉语 · 沙加尔等核心词 (2019 · BS 体系)',
    shortLabel: '上古 沙加尔',
    description: '基于 Sagart et al. (2019) PNAS 与 lexibank/sagartst (CC BY 4.0) 的 281 个基础词根上古拟音',
    defaultAliases: ['沙加尔', 'sagart'],
    storageKind: 'char-table',
  },
  {
    id: 'schuessler-oc',
    dictId: 'builtin:ltc-schuessler-oc',
    name: '上古汉语 · 许思莱最小上古音',
    shortLabel: '许思莱 OCM',
    description: 'Axel Schuessler《ABC上古汉语词源词典》(CC BY 4.0 CLDF，核心词源字表约 3,000 字，未收字不回退拼凑)',
    defaultAliases: ['许思莱上古', 'ocm'],
    storageKind: 'char-table',
  },
  {
    id: 'wangli-oc',
    dictId: 'builtin:ltc-wangli-oc',
    name: '上古汉语 · 王力拟音（规则推导）',
    shortLabel: '上古 王力',
    description: '依《汉语语音史》(1985) 30 韵部 × 33 声母规则由 CC0《广韵》与 Apache-2.0《说文》段注洁净推导，非原著逐字表',
    defaultAliases: ['王力上古'],
    storageKind: 'char-table',
  },
  {
    id: 'lifangkuei-oc',
    dictId: 'builtin:ltc-lifangkuei-oc',
    name: '上古汉语 · 李方桂拟音（规则推导）',
    shortLabel: '上古 李方桂',
    description: '依《上古音研究》(1971) 四元音、圆唇舌根音与清鼻流音规则由 CC0《广韵》与 Apache-2.0《说文》段注洁净推导，非原著逐字表',
    defaultAliases: ['李方桂', '李方桂上古'],
    storageKind: 'char-table',
  },
  {
    id: 'zhengzhang-oc',
    dictId: 'builtin:ltc-zhengzhang-oc',
    name: '上古汉语 · 郑张尚芳拟音（规则推导）',
    shortLabel: '上古 郑张',
    description: '依《上古音系》(2003/2013) 六元音、非三等长元音 ː、二等 -r- 介音与上 -ʔ / 去 -s 规则由 CC0《广韵》与 Apache-2.0《说文》段注洁净推导，非原著逐字表；也可在本地只读挂载自备《汉字音典》或导入个人合规词表对照使用',
    defaultAliases: ['郑张上古'],
    storageKind: 'char-table',
  },
  {
    id: 'schuessler-lhan',
    dictId: 'builtin:ltc-schuessler-lhan',
    name: '东汉汉语 · 许思莱后汉音',
    shortLabel: '东汉 LHan',
    description: 'Axel Schuessler 后汉音（CC BY 4.0 CLDF，核心词源字表约 3,000 字，四声未分阴阳 ˧/˧˥/˥˩/˧）',
    defaultAliases: ['东汉音', 'lhan'],
    storageKind: 'char-table',
  },
  {
    id: 'unt',
    dictId: 'builtin:ltc-unt',
    name: '中古汉语 · unt 切韵拟音（2026 RTR）',
    shortLabel: 'unt 切韵 2026',
    description: 'Wang & Gong (2026, Diachronica) 切韵音系拟音 RTR 方案（二等硬腭咽化 eˤ/oˤ/aˤ、非三等 RTR 与小舌声母；检索底表取自 nk2028 校订《广韵》3,893 小韵，合成改用阴阳八调五度符）',
    defaultAliases: ['unt切韵', 'unt拟音', 'unt2026', 'unt切韵rtr'],
    storageKind: 'qieyun',
  },
  {
    id: 'msoeg',
    dictId: 'builtin:ltc-msoeg',
    name: '中古汉语 · msoeg 拟音 V8',
    shortLabel: 'msoeg V8',
    description: 'msoeg V8 国际音标版（合成采用八调五度符，附注保留原生 上ʔ / 去h 记法）',
    defaultAliases: ['msoeg拟音', 'msoeg'],
    storageKind: 'qieyun',
  },
  {
    id: 'polyhedron',
    dictId: 'builtin:ltc-polyhedron',
    name: '中古汉语 · Polyhedron 古韵拟音（2022）',
    shortLabel: '古韵 2022',
    description: '依 Polyhedron 官方《切韵拼音汇集》2022 拟音与《中古汉语语音教程》第 19–22 课最新更新（见非三小舌 q/qʰ/ɴ、匣 ʁ、云 ɰ、三等 C 类央介音 ɨ̯/ʉ̯、梗摄实读 -ŋ/-k̚、高短上声），附注古韵罗马字',
    defaultAliases: ['古韵拟音', '古韵', 'polyhedron', '古韵2022', 'polyhedron2022'],
    storageKind: 'qieyun',
  },
  {
    id: 'polyhedron-2014',
    dictId: 'builtin:ltc-polyhedron-2014',
    name: '中古汉语 · Polyhedron 古韵拟音（2014）',
    shortLabel: '古韵 2014',
    description: '依 Polyhedron 官方《切韵拼音汇集》2014 拟音与《中古汉语语音教程》早期教程（舌根音 k/kʰ/ŋ/ɦ、零声母云母、二等 ɯ/u 介音、梗摄实读 -ŋ/-k̚、早期升调上声），附注古韵罗马字',
    defaultAliases: ['古韵2014', 'polyhedron2014', 'polyhedron-2014'],
    storageKind: 'qieyun',
  },
  {
    id: 'zhengzhang',
    dictId: 'builtin:ltc-zhengzhang',
    name: '中古汉语 · 郑张尚芳拟音',
    shortLabel: '郑张拟音',
    description: '郑张尚芳 38 声母 × 160 韵母切韵系统（含浊塞不送气与重纽 ˠ 标记）',
    defaultAliases: ['郑张中古', '郑张'],
    storageKind: 'qieyun',
  },
  {
    id: 'panwuyun',
    dictId: 'builtin:ltc-panwuyun',
    name: '中古汉语 · 潘悟云拟音',
    shortLabel: '潘悟云',
    description: '2023《汉语古音手册》拟音（保留平˧ 上˧˥ 去˥˩ 入˧ 四声调值）',
    defaultAliases: ['潘悟云'],
    storageKind: 'qieyun',
  },
  {
    id: 'wangli',
    dictId: 'builtin:ltc-wangli',
    name: '中古汉语 · 王力拟音',
    shortLabel: '王力拟音',
    description: '《汉语史稿》中古音系拟音（全浊送气与五度阴阳八调）',
    defaultAliases: ['王力中古', '王力'],
    storageKind: 'qieyun',
  },
  {
    id: 'karlgren',
    dictId: 'builtin:ltc-karlgren',
    name: '中古汉语 · 高本汉拟音',
    shortLabel: '高本汉',
    description: '《汉文典》(GSR) 后期拟音体系（全浊送气与阴阳八调）',
    defaultAliases: ['高本汉'],
    storageKind: 'qieyun',
  },
  {
    id: 'high-tang',
    dictId: 'builtin:ltc-high-tang',
    name: '盛唐汉语 · 平水韵拟音（unt）',
    shortLabel: '盛唐平水韵',
    description: '基于切韵地位推导的盛唐通用语与平水韵音系（unt 拟音，含五度声调与无除阻入声尾）',
    defaultAliases: ['盛唐'],
    storageKind: 'qieyun',
  },
  {
    id: 'mid-tang',
    dictId: 'builtin:ltc-mid-tang',
    name: '中唐汉语 · 韵图拟音（unt）',
    shortLabel: '中唐韵图',
    description: '据慧琳《一切经音义》及《韵镜》等韵图音系推导（unt 拟音）',
    defaultAliases: ['中唐'],
    storageKind: 'qieyun',
  },
  {
    id: 'n-song',
    dictId: 'builtin:ltc-n-song',
    name: '北宋汉语 · 声音唱和图拟音（unt）',
    shortLabel: '北宋唱和图',
    description: '据邵雍《皇极经世 · 声音唱和图》与北宋中原韵系推导（unt 表层拟音）',
    defaultAliases: ['北宋'],
    storageKind: 'qieyun',
  },
  {
    id: 'mongol',
    dictId: 'builtin:ltc-mongol',
    name: '元代汉语 · 蒙古字韵拟音（unt 2023）',
    shortLabel: '蒙古字韵',
    description: '依八思巴字《蒙古字韵》音系推导（unt 2023 无调拟音，附注保留八思巴字拼写）',
    defaultAliases: ['蒙古字韵'],
    storageKind: 'qieyun',
  },
  {
    id: 'zhongyuan',
    dictId: 'builtin:ltc-zhongyuan',
    name: '元代汉语 · 中原音韵拟音（unt 2021）',
    shortLabel: '中原音韵',
    description: '周德清《中原音韵》元代北曲官话音系（unt 2021 音值，阴平 ˧ / 阳平 ˧˥ / 上 ˨˩˦ / 去 ˥˩）',
    defaultAliases: ['中原音韵'],
    storageKind: 'qieyun',
  },
  {
    id: 'onp',
    dictId: 'builtin:ltc-onp',
    name: '近代汉语 · 老国音拟音（赵元任 / 307587）',
    shortLabel: '老国音',
    description: '民国初年标准国音（307587 切韵推导，采用赵元任五度调值符号、尖团分立与入声喉塞 ʔ）',
    defaultAliases: ['老国音'],
    storageKind: 'qieyun',
  },
] as const;

const SCHEME_META_BY_ID = new Map<HistoricalChineseSchemeId, HistoricalChineseSchemeMeta>(
  HISTORICAL_CHINESE_SCHEMES.map((s) => [s.id, s]),
);

export const HISTORICAL_CHINESE_SCHEME_IDS: readonly HistoricalChineseSchemeId[] =
  HISTORICAL_CHINESE_SCHEMES.map((s) => s.id);

export function isHistoricalChineseSchemeId(value: unknown): value is HistoricalChineseSchemeId {
  return typeof value === 'string' && SCHEME_META_BY_ID.has(value as HistoricalChineseSchemeId);
}

export function historicalSchemeFromDictId(dictId: string | undefined): HistoricalChineseSchemeId | null {
  if (!dictId || !dictId.startsWith('builtin:ltc-')) return null;
  const candidate = dictId.slice('builtin:ltc-'.length);
  return isHistoricalChineseSchemeId(candidate) ? candidate : null;
}

export interface HistoricalPositionMeta {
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

export interface HistoricalCharEntry {
  readonly char: string;
  readonly tradOrigin: string;
  readonly posIds: readonly string[];
}

export interface HistoricalSchemeReading {
  readonly ipa: string;
  readonly extraNote: string;
}

export interface HistoricalReadingDetail {
  readonly posId: string;
  readonly ipa: string;
  readonly extraNote: string;
  readonly tradOrigin: string;
  readonly meta?: HistoricalPositionMeta;
}

export interface HistoricalChineseLexicon {
  readonly schemeId: HistoricalChineseSchemeId;
  readonly positions: ReadonlyMap<string, HistoricalPositionMeta>;
  readonly chars: ReadonlyMap<string, HistoricalCharEntry>;
  readonly words: ReadonlyMap<string, readonly string[]>;
  readonly readings: ReadonlyMap<string, HistoricalSchemeReading>;
  readonly maxWordLen: number;
}

interface CoreTables {
  positions: Map<string, HistoricalPositionMeta>;
  chars: Map<string, HistoricalCharEntry>;
  words: Map<string, readonly string[]>;
  maxWordLen: number;
}

const DEFAULT_BASE_REL = 'vocal-tract/assets/mc-qieyun-v1/';
const coreCache = new Map<string, CoreTables>();
const coreInFlight = new Map<string, Promise<CoreTables>>();
const lexiconCache = new Map<string, HistoricalChineseLexicon>();
const lexiconInFlight = new Map<string, Promise<HistoricalChineseLexicon>>();

function normalizeHistoricalBaseUrl(baseUrl?: string): string {
  const base = ((typeof import.meta !== 'undefined' ? (import.meta as { env?: { BASE_URL?: string } }).env?.BASE_URL : undefined) || '/').replace(/\/?$/, '/');
  const raw = baseUrl ?? `${base}${DEFAULT_BASE_REL}`;
  return raw.replace(/\/?$/, '/');
}

function defaultBrowserUrl(baseUrl: string | undefined, fileName: string): string {
  return `${normalizeHistoricalBaseUrl(baseUrl)}${fileName}`;
}

async function readGzipText(relPath: string, baseUrl?: string): Promise<string> {
  const isNodeLike =
    typeof process !== 'undefined' &&
    Boolean(process.versions?.node) &&
    typeof window === 'undefined';

  if (!isNodeLike && typeof fetch === 'function') {
    const url = defaultBrowserUrl(baseUrl, relPath);
    const res = await fetch(url, { signal: AbortSignal.timeout(30_000) });
    if (!res.ok) throw new Error(`加载中古汉语词典资源失败 (${res.status}): ${url}`);
    const blob = await res.blob();
    const header = new Uint8Array(await blob.slice(0, 2).arrayBuffer());
    if (header[0] === 31 && header[1] === 139) {
      if (typeof DecompressionStream !== 'undefined') {
        return await new Response(blob.stream().pipeThrough(new DecompressionStream('gzip'))).text();
      }
      const buf = new Uint8Array(await blob.arrayBuffer());
      const zlibMod = await import(/* @vite-ignore */ 'node:zlib');
      return zlibMod.gunzipSync(buf).toString('utf8');
    }
    return await blob.text();
  }

  const [{ readFile }, { existsSync }, { resolve }, { gunzipSync }] = await Promise.all([
    import(/* @vite-ignore */ 'node:fs/promises'),
    import(/* @vite-ignore */ 'node:fs'),
    import(/* @vite-ignore */ 'node:path'),
    import(/* @vite-ignore */ 'node:zlib'),
  ]);
  const candidates = [
    resolve(process.cwd(), 'public', DEFAULT_BASE_REL, relPath),
    resolve(process.cwd(), '..', '..', 'public', DEFAULT_BASE_REL, relPath),
  ];
  const filePath = candidates.find((p) => existsSync(p)) ?? candidates[0];
  const compressed = await readFile(filePath);
  return (compressed[0] === 31 && compressed[1] === 139 ? gunzipSync(compressed) : compressed).toString('utf8');
}

function parsePositions(tsv: string): Map<string, HistoricalPositionMeta> {
  const map = new Map<string, HistoricalPositionMeta>();
  const lines = tsv.split(/\r?\n/u);
  for (let i = 1; i < lines.length; i++) {
    const line = lines[i];
    if (!line) continue;
    const [posId, desc, fanqie, initial, final, division, kaihe, chongniu, tone, qingzhuo] = line.split('\t');
    if (!posId) continue;
    map.set(posId, {
      posId,
      desc: desc ?? '',
      fanqie: fanqie ?? '',
      initial: initial ?? '',
      final: final ?? '',
      division: division ?? '',
      kaihe: kaihe ?? '',
      chongniu: chongniu ?? '',
      tone: tone ?? '',
      qingzhuo: qingzhuo ?? '',
    });
  }
  return map;
}

function parseChars(tsv: string): Map<string, HistoricalCharEntry> {
  const map = new Map<string, HistoricalCharEntry>();
  const lines = tsv.split(/\r?\n/u);
  for (let i = 1; i < lines.length; i++) {
    const line = lines[i];
    if (!line) continue;
    const [char, tradOrigin, posRaw] = line.split('\t');
    if (!char || !posRaw) continue;
    const posIds = posRaw.split(',').filter(Boolean);
    if (!posIds.length) continue;
    map.set(char, { char, tradOrigin: tradOrigin || char, posIds });
  }
  return map;
}

function parseWords(tsv: string): { words: Map<string, readonly string[]>; maxWordLen: number } {
  const words = new Map<string, readonly string[]>();
  let maxWordLen = 2;
  const lines = tsv.split(/\r?\n/u);
  for (let i = 1; i < lines.length; i++) {
    const line = lines[i];
    if (!line) continue;
    const [word, posRaw] = line.split('\t');
    if (!word || !posRaw) continue;
    const posIds = posRaw.split(',').filter(Boolean);
    if (!posIds.length) continue;
    words.set(word, posIds);
    const len = Array.from(word).length;
    if (len > maxWordLen) maxWordLen = len;
  }
  return { words, maxWordLen };
}

function parseSchemeReadings(tsv: string): Map<string, HistoricalSchemeReading> {
  const readings = new Map<string, HistoricalSchemeReading>();
  const lines = tsv.split(/\r?\n/u);
  for (let i = 1; i < lines.length; i++) {
    const line = lines[i];
    if (!line) continue;
    const [posId, ipa, extraNote = ''] = line.split('\t');
    if (!posId || !ipa) continue;
    readings.set(posId, { ipa, extraNote });
  }
  return readings;
}

async function loadCoreTables(baseUrl?: string): Promise<CoreTables> {
  const cacheKey = normalizeHistoricalBaseUrl(baseUrl);
  const hit = coreCache.get(cacheKey);
  if (hit) return hit;
  const pending = coreInFlight.get(cacheKey);
  if (pending) return pending;

  const task = (async () => {
    const [posTsv, charsTsv, wordsTsv] = await Promise.all([
      readGzipText('positions.tsv.gz', baseUrl),
      readGzipText('chars.tsv.gz', baseUrl),
      readGzipText('words.tsv.gz', baseUrl),
    ]);
    const { words, maxWordLen } = parseWords(wordsTsv);
    const core: CoreTables = {
      positions: parsePositions(posTsv),
      chars: parseChars(charsTsv),
      words,
      maxWordLen,
    };
    coreCache.set(cacheKey, core);
    return core;
  })().finally(() => {
    coreInFlight.delete(cacheKey);
  });
  coreInFlight.set(cacheKey, task);
  return task;
}

function parseCharTableScheme(
  schemeId: HistoricalChineseSchemeId,
  tsv: string,
): HistoricalChineseLexicon {
  const positions = new Map<string, HistoricalPositionMeta>();
  const charPosTemp = new Map<string, { tradOrigin: string; posIds: string[] }>();
  const readings = new Map<string, HistoricalSchemeReading>();
  const words = new Map<string, readonly string[]>();

  const lines = tsv.split(/\r?\n/u);
  let seq = 0;
  for (let i = 1; i < lines.length; i++) {
    const line = lines[i];
    if (!line) continue;
    const [ch, tradOrigin, ipa, desc = '', extraNote = ''] = line.split('\t');
    if (!ch || !ipa) continue;
    seq += 1;
    const posId = `ct_${seq}`;
    readings.set(posId, { ipa, extraNote });
    positions.set(posId, {
      posId,
      desc,
      fanqie: '',
      initial: '',
      final: '',
      division: '',
      kaihe: '',
      chongniu: '',
      tone: '',
      qingzhuo: '',
    });
    let bucket = charPosTemp.get(ch);
    if (!bucket) {
      bucket = { tradOrigin: tradOrigin || ch, posIds: [] };
      charPosTemp.set(ch, bucket);
    }
    bucket.posIds.push(posId);
  }
  const chars = new Map<string, HistoricalCharEntry>();
  for (const [ch, val] of charPosTemp.entries()) {
    chars.set(ch, { char: ch, tradOrigin: val.tradOrigin, posIds: val.posIds });
  }
  return {
    schemeId,
    positions,
    chars,
    words,
    readings,
    maxWordLen: 1,
  };
}

export async function loadHistoricalChineseDictionary(
  schemeId: HistoricalChineseSchemeId,
  baseUrl?: string,
): Promise<HistoricalChineseLexicon> {
  if (!HISTORICAL_CHINESE_SCHEME_IDS.includes(schemeId)) {
    throw new Error(`Unknown historical Chinese scheme id: ${String(schemeId)}`);
  }
  const normalizedBase = normalizeHistoricalBaseUrl(baseUrl);
  const key = `${schemeId}:${normalizedBase}`;
  const cached = lexiconCache.get(key);
  if (cached) return cached;
  const pending = lexiconInFlight.get(key);
  if (pending) return pending;

  const meta = SCHEME_META_BY_ID.get(schemeId)!;
  const task = (async () => {
    if (meta.storageKind === 'char-table') {
      const tsv = await readGzipText(`char-schemes/${schemeId}.tsv.gz`, normalizedBase);
      const lex = parseCharTableScheme(schemeId, tsv);
      lexiconCache.set(key, lex);
      return lex;
    }
    const [core, schemeTsv] = await Promise.all([
      loadCoreTables(normalizedBase),
      readGzipText(`schemes/${schemeId}.tsv.gz`, normalizedBase),
    ]);
    const readings = parseSchemeReadings(schemeTsv);
    const lex: HistoricalChineseLexicon = {
      schemeId,
      positions: core.positions,
      chars: core.chars,
      words: core.words,
      readings,
      maxWordLen: core.maxWordLen,
    };
    lexiconCache.set(key, lex);
    return lex;
  })().finally(() => {
    lexiconInFlight.delete(key);
  });
  lexiconInFlight.set(key, task);
  return task;
}

export function isHistoricalChineseDictionaryLoaded(schemeId: HistoricalChineseSchemeId, baseUrl?: string): boolean {
  return lexiconCache.has(`${schemeId}:${normalizeHistoricalBaseUrl(baseUrl)}`);
}

export function getCachedHistoricalChineseDictionary(
  schemeId: HistoricalChineseSchemeId,
  baseUrl?: string,
): HistoricalChineseLexicon | undefined {
  return lexiconCache.get(`${schemeId}:${normalizeHistoricalBaseUrl(baseUrl)}`);
}

/**
 * Resolve ordered candidate IPA strings for every Han character in a contiguous Han run,
 * using `words` (greedy longest match) for compound polyphone disambiguation and `chars`
 * as the full per-character Guangyun fallback ordered by classical reading frequency.
 */
export function lookupHistoricalChineseHanRun(
  hanRun: string,
  lexicon: HistoricalChineseLexicon,
): readonly (readonly string[])[] {
  const chars = Array.from(hanRun);
  const resolvedPosPerChar: Array<string | undefined> = new Array(chars.length).fill(undefined);

  let idx = 0;
  while (idx < chars.length) {
    let matchedLen = 0;
    const maxLen = Math.min(lexicon.maxWordLen, chars.length - idx);
    for (let len = maxLen; len >= 2; len--) {
      const slice = chars.slice(idx, idx + len).join('');
      let pids = lexicon.words.get(slice);
      if (!pids || pids.length !== len) {
        for (const altWord of zhScriptFallbackWords(slice)) {
          const altPids = lexicon.words.get(altWord);
          if (altPids && altPids.length === len) {
            pids = altPids;
            break;
          }
        }
      }
      if (pids && pids.length === len) {
        for (let k = 0; k < len; k++) resolvedPosPerChar[idx + k] = pids[k];
        matchedLen = len;
        break;
      }
    }
    idx += Math.max(1, matchedLen);
  }

  return chars.map((ch, k) => {
    const entry = lexicon.chars.get(ch);
    const orderedPids: string[] = [];
    const wordPid = resolvedPosPerChar[k];
    if (wordPid) orderedPids.push(wordPid);
    if (entry) {
      for (const pid of entry.posIds) {
        if (pid !== wordPid) orderedPids.push(pid);
      }
    } else {
      for (const altCh of zhScriptFallbackChars(ch)) {
        const altEntry = lexicon.chars.get(altCh);
        if (!altEntry) continue;
        for (const pid of altEntry.posIds) {
          if (pid !== wordPid && !orderedPids.includes(pid)) orderedPids.push(pid);
        }
      }
    }
    const ipas: string[] = [];
    const seen = new Set<string>();
    for (const pid of orderedPids) {
      const ipa = lexicon.readings.get(pid)?.ipa;
      if (ipa && !seen.has(ipa)) {
        seen.add(ipa);
        ipas.push(ipa);
      }
    }
    return ipas;
  });
}

export function lookupHistoricalCharDetails(
  ch: string,
  lexicon: HistoricalChineseLexicon,
): readonly HistoricalReadingDetail[] {
  const pushDetails = (entry: NonNullable<ReturnType<typeof lexicon.chars.get>>, seenPids: Set<string>, out: HistoricalReadingDetail[]) => {
    for (const pid of entry.posIds) {
      if (seenPids.has(pid)) continue;
      seenPids.add(pid);
      const rec = lexicon.readings.get(pid);
      if (!rec) continue;
      out.push({
        posId: pid,
        ipa: rec.ipa,
        extraNote: rec.extraNote,
        tradOrigin: entry.tradOrigin,
        meta: lexicon.positions.get(pid),
      });
    }
  };
  const out: HistoricalReadingDetail[] = [];
  const seenPids = new Set<string>();
  const direct = lexicon.chars.get(ch);
  if (direct) {
    pushDetails(direct, seenPids, out);
    return out;
  }
  for (const altCh of zhScriptFallbackChars(ch)) {
    const altEntry = lexicon.chars.get(altCh);
    if (altEntry) pushDetails(altEntry, seenPids, out);
  }
  return out;
}

export interface HistoricalCatalogSummaryEntry {
  readonly word: string;
  readonly tradOrigin: string;
  readonly choices: readonly string[];
  readonly details: readonly HistoricalReadingDetail[];
}

export function listHistoricalChineseCatalogEntries(
  lexicon: HistoricalChineseLexicon,
): readonly HistoricalCatalogSummaryEntry[] {
  const out: HistoricalCatalogSummaryEntry[] = [];
  for (const entry of lexicon.chars.values()) {
    const details = lookupHistoricalCharDetails(entry.char, lexicon);
    if (!details.length) continue;
    const choices: string[] = [];
    const seen = new Set<string>();
    for (const d of details) {
      if (!seen.has(d.ipa)) {
        seen.add(d.ipa);
        choices.push(d.ipa);
      }
    }
    out.push({
      word: entry.char,
      tradOrigin: entry.tradOrigin,
      choices,
      details,
    });
  }
  return out;
}

const tradToVariantsCache = new Map<string, Map<string, string[]>>();
const tradToVariantsInFlight = new Map<string, Promise<ReadonlyMap<string, readonly string[]>>>();

/**
 * Load one-way Traditional -> Simplified/Variant lookup map from cached `chars.tsv.gz`
 * (22,434 entries; splits slash-joined `tradOrigin` such as `"發/髮"`). Zero extra bundle bytes.
 */
export async function loadTraditionalToVariantsMap(
  baseUrl?: string,
): Promise<ReadonlyMap<string, readonly string[]>> {
  const key = normalizeHistoricalBaseUrl(baseUrl);
  const cached = tradToVariantsCache.get(key);
  if (cached) return cached;
  const pending = tradToVariantsInFlight.get(key);
  if (pending) return pending;

  const task = (async () => {
    const core = await loadCoreTables(baseUrl);
    const out = new Map<string, string[]>();
    const buckets = new Map<string, Set<string>>();

    for (const [variantChar, entry] of core.chars.entries()) {
      const origins = entry.tradOrigin
        .split('/')
        .map((s) => s.trim())
        .filter(Boolean);
      for (const trad of origins) {
        if (variantChar === trad) continue;
        let set = buckets.get(trad);
        if (!set) {
          set = new Set<string>();
          buckets.set(trad, set);
        }
        set.add(variantChar);
      }
    }
    for (const [trad, set] of buckets.entries()) {
      out.set(trad, [...set]);
    }
    tradToVariantsCache.set(key, out);
    return out;
  })().finally(() => {
    tradToVariantsInFlight.delete(key);
  });
  tradToVariantsInFlight.set(key, task);
  return task;
}

/**
 * Expose cached Qieyun position metadata (`positions.tsv.gz` & `chars.tsv.gz`) so the
 * Custom Rule-Based OC Generator can resolve exact kaihe/chongniu/qingzhuo without
 * altering any static `.tsv.gz` asset.
 */
export async function loadHistoricalCorePositions(baseUrl?: string): Promise<{
  readonly positions: ReadonlyMap<string, HistoricalPositionMeta>;
  readonly chars: ReadonlyMap<string, HistoricalCharEntry>;
}> {
  const core = await loadCoreTables(baseUrl);
  return {
    positions: core.positions,
    chars: core.chars,
  };
}
