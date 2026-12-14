/**
 * Direct client-side reader & per-dialect downloader for the upstream `osfans/MCPDict` repository.
 * Fetches `tools/tables/output/_詳情.json` and single-dialect `<key>.tsv` directly from jsDelivr /
 * GitHub Raw into the user's browser, with zero data hosted or proxied by VoxFigura servers.
 */
import { foldZhTradToSimp, loadTraditionalToVariantsMap } from '@vocalcut/g2p';
import type {
  McpDictCatalogResponse,
  McpDictDialectMeta,
  McpDictExportResponse,
  McpDictFacet,
  McpDictLookupItem,
  McpDictReading,
} from './mcpdict-client';
import {
  BUILTIN_DIALECT_DUPLICATE_RULES,
  BUILTIN_HISTORICAL_DUPLICATE_RULES,
  fillHistoricalEmptyTones,
  GY_PACKED_SLOTS,
  HISTORICAL_INFO_RE,
  IPA_EXEMPT_NAME_RE,
  NON_IPA_INFO_RE,
  NON_SINITIC_OR_ORTHO_PART_RE,
  STANDALONE_HISTORICAL_KEYS,
  ZT_PACKED_SLOTS,
  ZYYY_PACKED_SLOTS,
  buildMcpExportFromTsv,
  normalizeMcpDictItemCell,
  parseMcpDictTsvRows,
  parseMcpTonesJson,
  probeMcpDialectSamples,
  type McpIndexedItem,
  type McpTonesMap,
} from './mcpdict-cleaner';

export const MCPDICT_REMOTE_MIRRORS = [
  {
    id: 'jsdelivr',
    label: 'jsDelivr CDN',
    baseUrl: 'https://cdn.jsdelivr.net/gh/osfans/MCPDict@master/tools/tables/output/',
  },
  {
    id: 'github-raw',
    label: 'GitHub Raw',
    baseUrl: 'https://raw.githubusercontent.com/osfans/MCPDict/master/tools/tables/output/',
  },
] as const;

const DETAILS_FILENAME = '_詳情.json';
const REMOTE_IDB_NAME = 'vocalcut-mcpdict-remote-v1';
const REMOTE_IDB_STORE = 'meta';
const REMOTE_IDB_DETAILS_KEY = 'details-json';
const REMOTE_CACHE_TTL_MS = 24 * 60 * 60 * 1000;
const REMOTE_TSV_LRU_MAX = 6;
const HTML_TAG_RE = /<[^>]+>/gu;

interface CachedRemoteDetails {
  fetchedAt: number;
  mirrorId: string;
  mirrorLabel: string;
  rawJson: string;
}

interface RemoteProbeEntry {
  synthTier: 'ipa_ready' | 'lookup_only';
  probeReason: string;
  isToneless: boolean;
  wordCount?: number;
  isMicro?: boolean;
}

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

let indexedRows: McpIndexedItem[] = [];
let indexedByKey = new Map<string, McpIndexedItem>();
let indexMeta: { fetchedAt: number; mirrorId: string; mirrorLabel: string } | null = null;
let indexInFlight: Promise<{ total: number; fetchedAt: number; mirrorLabel: string; fromCache: boolean }> | null = null;
let bidirectionalVariantsPromise: Promise<Map<string, Set<string>>> | null = null;

const remoteProbeCache = new Map<string, RemoteProbeEntry>();
const remoteTsvCache = new Map<string, { text: string; url: string; mirrorLabel: string }>();
const tsvInFlight = new Map<string, Promise<{ text: string; url: string; mirrorLabel: string }>>();

function combineAbortAndTimeout(signal?: AbortSignal, timeoutMs = 25_000): AbortSignal | undefined {
  const hasTimeout = typeof AbortSignal !== 'undefined' && typeof AbortSignal.timeout === 'function';
  const timeoutSig = hasTimeout ? AbortSignal.timeout(timeoutMs) : undefined;
  if (signal && timeoutSig) {
    if (typeof AbortSignal.any === 'function') {
      return AbortSignal.any([signal, timeoutSig]);
    }
    return signal;
  }
  return signal ?? timeoutSig;
}

function foldSearchZh(text: string): string {
  return foldZhTradToSimp(text).toLowerCase();
}

function stripHtml(raw: unknown): string {
  return String(raw ?? '').replace(HTML_TAG_RE, '').trim();
}

function extractProvince(location: string): string {
  const loc = (location || '').trim();
  if (!loc) return '未标行政区';
  for (const prov of PROVINCE_TOKENS) {
    if (loc.includes(prov)) {
      return foldZhTradToSimp(prov).replace(/^台湾$/u, '台湾');
    }
  }
  const head = loc.split(/[\s,/，]+/u, 1)[0]?.trim() ?? '';
  return head || '未标行政区';
}

function safeInt(raw: unknown): number {
  if (typeof raw === 'number' && Number.isFinite(raw)) return Math.trunc(raw);
  const s = String(raw ?? '').replace(/,/gu, '').trim();
  if (!s) return 0;
  const n = Number.parseInt(s, 10);
  return Number.isFinite(n) ? n : 0;
}

function buildToneSummary(tonesMap: McpTonesMap): string {
  return Object.entries(tonesMap)
    .filter(([, [val]]) => Boolean(val))
    .slice(0, 8)
    .map(([k, [val]]) => `${k}:${val}`)
    .join(', ');
}

function formatLocationDisplay(rawLoc: string): string {
  const s = rawLoc.trim();
  if (!s) return '';
  return s.replace(/\//gu, ' ');
}

export function parseRemoteMcpDetailsJson(rawJson: string): McpIndexedItem[] {
  const parsed = JSON.parse(rawJson) as Record<string, Record<string, unknown>>;
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Error('上游 _詳情.json 格式无效');
  }
  const items: McpIndexedItem[] = [];

  for (const [rawKey, rec] of Object.entries(parsed)) {
    if (!rec || typeof rec !== 'object') continue;
    const langKey = rawKey.trim();
    const shortName = String(rec['簡稱'] ?? rec['简称'] ?? langKey).trim();
    const name = String(rec['語言'] ?? rec['语言'] ?? shortName).trim();
    if (!langKey || SKIP_INFO_KEYS.has(langKey) || (!name && !shortName)) continue;

    const atlasPart = String(rec['地圖集二分區'] ?? rec['地图集二分区'] ?? '').trim();
    const yindianPart = String(rec['音典分區'] ?? rec['音典分区'] ?? '').trim();
    const rawLocation = String(rec['地點'] ?? rec['地点'] ?? '').trim();
    const location = formatLocationDisplay(rawLocation);
    const rawProv = String(rec['省'] ?? '').trim();
    let province = rawProv
      ? foldZhTradToSimp(rawProv)
      : rawLocation.includes('/')
        ? foldZhTradToSimp(rawLocation.split('/', 1)[0].trim()) || '未标行政区'
        : extractProvince(rawLocation);

    const wordCount = safeInt(rec['字數'] ?? rec['字数']);
    const mapLevel = safeInt(rec['地圖級別'] ?? rec['地图级别']);
    const adminLevel = String(rec['行政區級別'] ?? rec['行政区级别'] ?? '').trim();
    const islandVal = rec['方言島'] ?? rec['方言岛'];
    const isIsland = islandVal === true || ['1', 'true', 'True', '是'].includes(String(islandVal ?? '').trim());
    const tonesMap = parseMcpTonesJson(rec['聲調'] ?? rec['声调']);
    const sourceBook = stripHtml(rec['字表來源'] ?? rec['字表来源']);
    const reference = stripHtml(rec['參考文獻'] ?? rec['参考文献']);

    const coreMeta = `${name} ${shortName} ${yindianPart} ${atlasPart}`;
    const isHistKey = STANDALONE_HISTORICAL_KEYS.has(langKey) || STANDALONE_HISTORICAL_KEYS.has(name);
    const isHistorical = isHistKey || HISTORICAL_INFO_RE.test(coreMeta);

    let isNonIpaMeta = false;
    if (!isHistorical) {
      if (NON_IPA_INFO_RE.test(coreMeta)) {
        isNonIpaMeta = true;
      } else if (NON_SINITIC_OR_ORTHO_PART_RE.test(coreMeta) && !IPA_EXEMPT_NAME_RE.test(`${name} ${shortName}`)) {
        isNonIpaMeta = true;
      }
    }
    const isMicro = wordCount > 0 && wordCount < 500;

    if (langKey === '廣韻' || langKey === 'GY' || name === '廣韻') {
      for (const [slotIdx, vName, vShort, dupId, dupKind] of GY_PACKED_SLOTS) {
        const vLoc = location || '切韻 / 廣韻音系';
        const vPart = yindianPart || atlasPart || '歷史音－中古切韻';
        items.push({
          langKey: `廣韻::${slotIdx}`,
          sourceColumn: langKey,
          packedKind: 'gy',
          packedSlot: slotIdx,
          historicalKind: '',
          name: vName,
          shortName: vShort,
          location: vLoc,
          province: '历史音',
          atlasPartition: atlasPart || '歷史音－中古切韻',
          partition: vPart,
          wordCount,
          toneSummary: '平˧ 上˧˥ 去˥˩ 入˧',
          tonesMap,
          sourceBook,
          reference,
          isNonIpaMeta: false,
          isHistorical: true,
          isMicro: false,
          isTonelessMeta: false,
          synthTier: 'ipa_ready',
          probeReason: '',
          duplicateBuiltinId: dupId,
          duplicateKind: dupKind,
          mapLevel,
          adminLevel,
          isIsland: false,
          origIdx: items.length,
          nameFold: foldSearchZh(vName),
          shortFold: foldSearchZh(vShort),
          hayFold: foldSearchZh(`${vName} ${vShort} ${vLoc} ${vPart}`),
        });
      }
      continue;
    }

    if (langKey === '中唐' || langKey === 'ZT' || name === '中唐') {
      const ztTones = fillHistoricalEmptyTones(tonesMap, 'mc');
      const ztSummary = buildToneSummary(ztTones) || '平˧ 上˧˥ 去˥˩ 入˧';
      for (const [slotIdx, vName, vShort, dupId, dupKind] of ZT_PACKED_SLOTS) {
        const vLoc = location || '中唐韻圖音系';
        const vPart = yindianPart || atlasPart || '歷史音－中唐韻圖';
        items.push({
          langKey: `中唐::${slotIdx}`,
          sourceColumn: langKey,
          packedKind: 'zt',
          packedSlot: slotIdx,
          historicalKind: '',
          name: vName,
          shortName: vShort,
          location: vLoc,
          province: '历史音',
          atlasPartition: atlasPart || '歷史音－中唐韻圖',
          partition: vPart,
          wordCount,
          toneSummary: ztSummary,
          tonesMap: ztTones,
          sourceBook,
          reference,
          isNonIpaMeta: false,
          isHistorical: true,
          isMicro: false,
          isTonelessMeta: false,
          synthTier: 'ipa_ready',
          probeReason: '',
          duplicateBuiltinId: dupId,
          duplicateKind: dupKind,
          mapLevel,
          adminLevel,
          isIsland: false,
          origIdx: items.length,
          nameFold: foldSearchZh(vName),
          shortFold: foldSearchZh(vShort),
          hayFold: foldSearchZh(`${vName} ${vShort} ${vLoc} ${vPart}`),
        });
      }
      continue;
    }

    if (langKey === '中原音韻' || langKey === 'ZYYY' || name === '中原音韻') {
      const zyTones = fillHistoricalEmptyTones(tonesMap, 'zyyy');
      const zySummary = buildToneSummary(zyTones) || '陰平˧ 陽平˧˥ 上˨˩˦ 去˥˩';
      for (const [slotIdx, vName, vShort, dupId, dupKind] of ZYYY_PACKED_SLOTS) {
        const vLoc = location || '元代北曲官話';
        const vPart = yindianPart || atlasPart || '歷史音－中原音韻';
        items.push({
          langKey: `中原音韻::${slotIdx}`,
          sourceColumn: langKey,
          packedKind: 'zyyy',
          packedSlot: slotIdx,
          historicalKind: '',
          name: vName,
          shortName: vShort,
          location: vLoc,
          province: '历史音',
          atlasPartition: atlasPart || '歷史音－近代官話',
          partition: vPart,
          wordCount,
          toneSummary: zySummary,
          tonesMap: zyTones,
          sourceBook,
          reference,
          isNonIpaMeta: false,
          isHistorical: true,
          isMicro: false,
          isTonelessMeta: false,
          synthTier: 'ipa_ready',
          probeReason: '',
          duplicateBuiltinId: dupId,
          duplicateKind: dupKind,
          mapLevel,
          adminLevel,
          isIsland: false,
          origIdx: items.length,
          nameFold: foldSearchZh(vName),
          shortFold: foldSearchZh(vShort),
          hayFold: foldSearchZh(`${vName} ${vShort} ${vLoc} ${vPart}`),
        });
      }
      continue;
    }

    let histKind: '' | 'baisha' | 'old_chinese' = '';
    if (/白[－\-—]?沙上古|^BA$/u.test(`${name} ${shortName} ${langKey}`)) {
      histKind = 'baisha';
    } else if (
      /鄭張上古|郑张上古|^SG$/u.test(`${name} ${shortName} ${langKey}`) ||
      (isHistorical && /上古/u.test(`${name} ${yindianPart}`))
    ) {
      histKind = 'old_chinese';
    }

    let effTones = tonesMap;
    if (isHistorical && !histKind && Object.keys(effTones).length > 0 && Object.values(effTones).some(([v]) => !v)) {
      effTones = fillHistoricalEmptyTones(effTones, 'mc');
    }

    let dupBuiltinId = '';
    let dupKind: 'exact' | 'upgrade' | 'complementary' | '' = '';
    if (isHistorical) {
      if (!location && !rawProv) province = '历史音';
      const histHay = `${name} ${shortName} ${langKey}`;
      for (const [pat, bId, dKind] of BUILTIN_HISTORICAL_DUPLICATE_RULES) {
        if (pat.test(histHay)) {
          dupBuiltinId = bId;
          dupKind = dKind;
          break;
        }
      }
    } else {
      for (const [pat, bId, dKind] of BUILTIN_DIALECT_DUPLICATE_RULES) {
        if (pat.test(langKey) || pat.test(name)) {
          dupBuiltinId = bId;
          dupKind = dKind;
          break;
        }
      }
    }

    const toneVals = Object.values(effTones);
    const isTonelessMeta = !isHistorical && toneVals.length > 0 && !toneVals.some(([v]) => Boolean(v));
    const dispName = name || langKey;
    const dispShort = shortName || name || langKey;
    const dispPart = yindianPart || atlasPart || (isHistorical ? '歷史音' : '');

    items.push({
      langKey,
      sourceColumn: langKey,
      packedKind: '',
      packedSlot: 0,
      historicalKind: histKind,
      name: dispName,
      shortName: dispShort,
      location,
      province,
      atlasPartition: atlasPart,
      partition: dispPart,
      wordCount,
      toneSummary: buildToneSummary(effTones),
      tonesMap: effTones,
      sourceBook,
      reference,
      isNonIpaMeta,
      isHistorical,
      isMicro,
      isTonelessMeta,
      synthTier: isNonIpaMeta ? 'lookup_only' : 'ipa_ready',
      probeReason: isNonIpaMeta ? '词表元数据标注为非 IPA 方案' : '',
      duplicateBuiltinId: dupBuiltinId || undefined,
      duplicateKind: dupKind,
      mapLevel,
      adminLevel,
      isIsland,
      origIdx: items.length,
      nameFold: foldSearchZh(dispName),
      shortFold: foldSearchZh(dispShort),
      hayFold: foldSearchZh(`${dispName} ${dispShort} ${location} ${dispPart} ${atlasPart}`),
    });
  }

  return items;
}

async function openRemoteIdb(): Promise<IDBDatabase | null> {
  if (typeof indexedDB === 'undefined') return null;
  try {
    return await new Promise<IDBDatabase>((resolve, reject) => {
      const req = indexedDB.open(REMOTE_IDB_NAME, 1);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(REMOTE_IDB_STORE)) {
          db.createObjectStore(REMOTE_IDB_STORE);
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error ?? new Error('IndexedDB open failed'));
    });
  } catch {
    return null;
  }
}

async function readCachedDetails(): Promise<CachedRemoteDetails | null> {
  const db = await openRemoteIdb();
  if (!db) return null;
  try {
    return await new Promise<CachedRemoteDetails | null>((resolve) => {
      const tx = db.transaction(REMOTE_IDB_STORE, 'readonly');
      const req = tx.objectStore(REMOTE_IDB_STORE).get(REMOTE_IDB_DETAILS_KEY);
      req.onsuccess = () => resolve((req.result as CachedRemoteDetails | undefined) ?? null);
      req.onerror = () => resolve(null);
      tx.oncomplete = () => db.close();
      tx.onabort = () => db.close();
    });
  } catch {
    try {
      db.close();
    } catch {
      /* Ignore close error */
    }
    return null;
  }
}

async function writeCachedDetails(entry: CachedRemoteDetails): Promise<void> {
  const db = await openRemoteIdb();
  if (!db) return;
  try {
    await new Promise<void>((resolve) => {
      const tx = db.transaction(REMOTE_IDB_STORE, 'readwrite');
      tx.objectStore(REMOTE_IDB_STORE).put(entry, REMOTE_IDB_DETAILS_KEY);
      tx.oncomplete = () => {
        db.close();
        resolve();
      };
      tx.onerror = () => {
        db.close();
        resolve();
      };
      tx.onabort = () => {
        db.close();
        resolve();
      };
    });
  } catch {
    try {
      db.close();
    } catch {
      /* Ignore close error */
    }
  }
}

export async function fetchUpstreamMcpText(
  filename: string,
  signal?: AbortSignal,
): Promise<{ text: string; mirrorId: string; mirrorLabel: string; url: string }> {
  const encoded = encodeURIComponent(filename);
  let lastError = '网络请求失败';
  for (const mirror of MCPDICT_REMOTE_MIRRORS) {
    if (signal?.aborted) {
      throw new DOMException('Aborted', 'AbortError');
    }
    const url = `${mirror.baseUrl}${encoded}`;
    try {
      const reqSignal = combineAbortAndTimeout(signal, 25_000);
      const resp = await fetch(url, reqSignal ? { signal: reqSignal } : undefined);
      if (!resp.ok) {
        lastError = `${mirror.label} HTTP ${resp.status}`;
        continue;
      }
      const text = await resp.text();
      if (!text) {
        lastError = `${mirror.label} 返回空文件`;
        continue;
      }
      return { text, mirrorId: mirror.id, mirrorLabel: mirror.label, url };
    } catch (err) {
      if (signal?.aborted) throw err;
      lastError = `${mirror.label}: ${err instanceof Error ? err.message : String(err)}`;
    }
  }
  throw new Error(`无法从《汉字音典》官方仓库获取「${filename}」（${lastError}）`);
}

function hydrateIndex(rawJson: string, fetchedAt: number, mirrorId: string, mirrorLabel: string): number {
  const parsed = parseRemoteMcpDetailsJson(rawJson);
  indexedRows = parsed;
  indexedByKey = new Map(parsed.map((item) => [item.langKey, item]));
  indexMeta = { fetchedAt, mirrorId, mirrorLabel };
  return parsed.length;
}

export async function loadRemoteMcpIndex(
  opts: { forceRefresh?: boolean; signal?: AbortSignal } = {},
): Promise<{ total: number; fetchedAt: number; mirrorLabel: string; fromCache: boolean }> {
  if (!opts.forceRefresh && indexedRows.length > 0 && indexMeta) {
    return {
      total: indexedRows.length,
      fetchedAt: indexMeta.fetchedAt,
      mirrorLabel: indexMeta.mirrorLabel,
      fromCache: true,
    };
  }

  if (!opts.forceRefresh && indexInFlight) {
    return indexInFlight;
  }

  const task = (async () => {
    const cached = opts.forceRefresh ? null : await readCachedDetails();
    const now = Date.now();
    if (cached && now - cached.fetchedAt < REMOTE_CACHE_TTL_MS && cached.rawJson) {
      try {
        const total = hydrateIndex(cached.rawJson, cached.fetchedAt, cached.mirrorId, cached.mirrorLabel);
        return {
          total,
          fetchedAt: cached.fetchedAt,
          mirrorLabel: cached.mirrorLabel,
          fromCache: true,
        };
      } catch {
        /* Corrupt cache entry: fall through to fresh fetch */
      }
    }

    try {
      const fetched = await fetchUpstreamMcpText(DETAILS_FILENAME, opts.signal);
      const fetchedAt = Date.now();
      const total = hydrateIndex(fetched.text, fetchedAt, fetched.mirrorId, fetched.mirrorLabel);
      await writeCachedDetails({
        fetchedAt,
        mirrorId: fetched.mirrorId,
        mirrorLabel: fetched.mirrorLabel,
        rawJson: fetched.text,
      });
      return {
        total,
        fetchedAt,
        mirrorLabel: fetched.mirrorLabel,
        fromCache: false,
      };
    } catch (err) {
      // Offline / network blip fallback: reuse stale IndexedDB snapshot if available
      const stale = cached ?? (await readCachedDetails());
      if (stale?.rawJson) {
        try {
          const total = hydrateIndex(stale.rawJson, stale.fetchedAt, stale.mirrorId, stale.mirrorLabel);
          return {
            total,
            fetchedAt: stale.fetchedAt,
            mirrorLabel: `${stale.mirrorLabel} (离线缓存)`,
            fromCache: true,
          };
        } catch {
          /* Ignore broken cache */
        }
      }
      throw err;
    }
  })();

  if (!opts.forceRefresh) {
    indexInFlight = task;
  }
  try {
    return await task;
  } finally {
    if (indexInFlight === task) {
      indexInFlight = null;
    }
  }
}

function rankKeyForQuery(item: McpIndexedItem, qRaw: string, qFold: string): [number, number, number, number, number, number, number] {
  const nameL = item.name.toLowerCase();
  const shortL = item.shortName.toLowerCase();
  const nameF = item.nameFold || nameL;
  const shortF = item.shortFold || shortL;
  const suffixes = ['', '話', '话', '閒話', '闲话', '白話', '白话', '話語', '话语'];
  const exactRaw = shortL === qRaw || suffixes.some((s) => nameL === `${qRaw}${s}`);
  const exactFold = shortF === qFold || suffixes.some((s) => nameF === `${qFold}${s}`);

  let tier = 3;
  if (exactRaw || exactFold) tier = 0;
  else if (
    shortL.startsWith(qRaw) ||
    nameL.startsWith(qRaw) ||
    shortF.startsWith(qFold) ||
    nameF.startsWith(qFold)
  ) {
    tier = 1;
  } else if (
    shortL.includes(qRaw) ||
    nameL.includes(qRaw) ||
    shortF.includes(qFold) ||
    nameF.includes(qFold)
  ) {
    tier = 2;
  }

  const adminRank = /省會|省会|省級|省级|地級|地级/u.test(item.adminLevel) ? 0 : 1;
  return [
    tier,
    item.isIsland ? 1 : 0,
    -item.mapLevel,
    adminRank,
    nameL.length,
    -item.wordCount,
    item.origIdx,
  ];
}

function compareRankTuples(a: readonly number[], b: readonly number[]): number {
  for (let i = 0; i < a.length; i++) {
    if (a[i] !== b[i]) return a[i] < b[i] ? -1 : 1;
  }
  return 0;
}

function toPublicRemoteMeta(item: McpIndexedItem): McpDictDialectMeta {
  const cached = remoteProbeCache.get(item.langKey);
  const wordCount = cached?.wordCount ?? item.wordCount;
  const isMicro = cached?.isMicro ?? item.isMicro;
  return {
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
    isMicro,
    isToneless: cached ? cached.isToneless : item.isTonelessMeta,
    synthTier: cached ? cached.synthTier : item.isNonIpaMeta ? 'lookup_only' : 'ipa_ready',
    probeReason: cached ? cached.probeReason : item.isNonIpaMeta ? '词表元数据标注为非 IPA 方案' : '',
    duplicateBuiltinId: item.duplicateBuiltinId,
    duplicateKind: item.duplicateKind,
  };
}

export function queryRemoteMcpCatalog(
  params: {
    groupBy?: 'province' | 'atlas' | 'yindian';
    region?: string;
    partition?: string;
    query?: string;
    ipaOnly?: boolean;
    historyOnly?: boolean;
    hideBuiltinDups?: boolean;
    langKeys?: string[];
    limit?: number;
    offset?: number;
  } = {},
): McpDictCatalogResponse {
  if (!indexedRows.length) {
    return { ok: true, total: 0, facets: [], items: [] };
  }
  const groupBy = params.groupBy ?? 'province';
  const region = params.region ?? '';
  const partition = params.partition ?? '';
  const rawQuery = (params.query ?? '').trim();
  const qRaw = rawQuery.toLowerCase();
  const qFold = qRaw ? foldSearchZh(rawQuery) : '';
  const ipaOnly = params.ipaOnly !== false;
  const historyOnly = Boolean(params.historyOnly);
  const hideBuiltinDups = Boolean(params.hideBuiltinDups);
  const keySet = params.langKeys ? new Set(params.langKeys.map((k) => k.trim()).filter(Boolean)) : null;

  const filtered: McpIndexedItem[] = [];
  const facetCounts = new Map<string, number>();

  for (const item of indexedRows) {
    if (keySet && !keySet.has(item.langKey)) continue;
    const cachedProbe = remoteProbeCache.get(item.langKey);
    if (ipaOnly) {
      if (item.isNonIpaMeta) continue;
      if (cachedProbe?.synthTier === 'lookup_only') continue;
    }
    if (historyOnly && !item.isHistorical) continue;
    if (hideBuiltinDups && item.duplicateKind === 'exact') continue;

    const facetVal =
      groupBy === 'province'
        ? item.province
        : groupBy === 'atlas'
          ? item.atlasPartition || '未分区'
          : item.partition || '未分区';
    facetCounts.set(facetVal, (facetCounts.get(facetVal) ?? 0) + 1);

    if (region && item.province !== region) continue;
    if (partition && item.atlasPartition !== partition && item.partition !== partition) continue;

    if (qRaw) {
      const hayRaw = `${item.name} ${item.shortName} ${item.location} ${item.partition} ${item.atlasPartition}`.toLowerCase();
      if (!hayRaw.includes(qRaw) && !item.hayFold.includes(qFold)) continue;
    }
    filtered.push(item);
  }

  if (qRaw && filtered.length > 1) {
    const decorated = filtered.map((item) => ({ item, rank: rankKeyForQuery(item, qRaw, qFold) }));
    decorated.sort((a, b) => compareRankTuples(a.rank, b.rank));
    filtered.splice(0, filtered.length, ...decorated.map((d) => d.item));
  }

  const facets: McpDictFacet[] = [...facetCounts.entries()]
    .sort((a, b) => (b[1] !== a[1] ? b[1] - a[1] : a[0].localeCompare(b[0])))
    .map(([name, count]) => ({ name, count }));

  const safeOffset = Math.max(0, params.offset ?? 0);
  const safeLimit = Math.max(1, Math.min(300, params.limit ?? 120));
  const sliced = filtered.slice(safeOffset, safeOffset + safeLimit).map(toPublicRemoteMeta);

  return {
    ok: true,
    total: filtered.length,
    facets,
    items: sliced,
  };
}

async function fetchRemoteDialectTsv(
  sourceColumn: string,
  signal?: AbortSignal,
): Promise<{ text: string; url: string; mirrorLabel: string }> {
  const filename = `${sourceColumn}.tsv`;
  const cached = remoteTsvCache.get(filename);
  if (cached) {
    // Refresh LRU position
    remoteTsvCache.delete(filename);
    remoteTsvCache.set(filename, cached);
    return cached;
  }
  const existing = tsvInFlight.get(filename);
  if (existing) {
    return existing;
  }

  const task = (async () => {
    const res = await fetchUpstreamMcpText(filename, signal);
    const val = { text: res.text, url: res.url, mirrorLabel: res.mirrorLabel };
    if (remoteTsvCache.size >= REMOTE_TSV_LRU_MAX) {
      const oldestKey = remoteTsvCache.keys().next().value;
      if (oldestKey) remoteTsvCache.delete(oldestKey);
    }
    remoteTsvCache.set(filename, val);
    return val;
  })();

  tsvInFlight.set(filename, task);
  try {
    return await task;
  } finally {
    if (tsvInFlight.get(filename) === task) {
      tsvInFlight.delete(filename);
    }
  }
}

async function getBidirectionalVariantsMap(): Promise<Map<string, Set<string>>> {
  if (bidirectionalVariantsPromise) return bidirectionalVariantsPromise;
  bidirectionalVariantsPromise = (async () => {
    const out = new Map<string, Set<string>>();
    try {
      const raw = await loadTraditionalToVariantsMap();
      for (const [k, vals] of raw.entries()) {
        if (Array.from(k).length !== 1) continue;
        let bucket = out.get(k);
        if (!bucket) {
          bucket = new Set([k]);
          out.set(k, bucket);
        }
        for (const v of vals) {
          if (Array.from(v).length !== 1) continue;
          bucket.add(v);
          let rev = out.get(v);
          if (!rev) {
            rev = new Set([v]);
            out.set(v, rev);
          }
          rev.add(k);
        }
      }
    } catch {
      /* Variants map optional in minimal test environments */
    }
    return out;
  })();
  return bidirectionalVariantsPromise;
}

export async function exportRemoteMcpDictDialect(
  langKey: string,
  signal?: AbortSignal,
): Promise<McpDictExportResponse & { sourceUrl: string; mirrorLabel: string }> {
  await loadRemoteMcpIndex({ signal });
  const item = indexedByKey.get(langKey.trim());
  if (!item) {
    throw new Error(`《汉字音典》官方仓库索引中未找到语言点：${langKey}`);
  }
  const [{ text, url, mirrorLabel }, variantsMap] = await Promise.all([
    fetchRemoteDialectTsv(item.sourceColumn, signal),
    getBidirectionalVariantsMap(),
  ]);
  const { probe, response } = buildMcpExportFromTsv(item, text, variantsMap);
  remoteProbeCache.set(item.langKey, {
    synthTier: probe.synthTier,
    probeReason: probe.probeReason,
    isToneless: probe.isToneless,
    wordCount: response.dialect.wordCount,
    isMicro: response.dialect.isMicro,
  });
  if (probe.synthTier === 'lookup_only') {
    throw new Error(`「${item.name}」仅支持查阅，暂不可用于语音合成（${probe.probeReason}）。`);
  }
  return {
    ...response,
    sourceUrl: url,
    mirrorLabel,
  };
}

export async function lookupRemoteMcpDialectChar(
  langKey: string,
  rawChar: string,
  signal?: AbortSignal,
): Promise<{ item: McpDictLookupItem; variants: string[]; sourceUrl: string; mirrorLabel: string }> {
  const clean = rawChar.trim();
  const firstCh = Array.from(clean)[0] ?? '';
  if (!firstCh) {
    throw new Error('请输入要查询的汉字');
  }
  await loadRemoteMcpIndex({ signal });
  const item = indexedByKey.get(langKey.trim());
  if (!item) {
    throw new Error(`《汉字音典》官方仓库索引中未找到语言点：${langKey}`);
  }
  const [{ text, url, mirrorLabel }, variantsMap] = await Promise.all([
    fetchRemoteDialectTsv(item.sourceColumn, signal),
    getBidirectionalVariantsMap(),
  ]);

  const candSet = new Set<string>([firstCh]);
  for (const v of variantsMap.get(firstCh) ?? []) {
    if (Array.from(v).length === 1) candSet.add(v);
  }
  const variants = [...candSet];
  const parsedRows = parseMcpDictTsvRows(text);
  const probe = probeMcpDialectSamples(
    item,
    parsedRows.slice(0, 120).map((r) => r.rawCell),
  );

  const readings: McpDictReading[] = [];
  const seenIpa = new Set<string>();
  const rawCells: string[] = [];

  for (const row of parsedRows) {
    if (!row.words.some((w) => candSet.has(w))) continue;
    rawCells.push(row.rawCell);
    const norms = normalizeMcpDictItemCell(item, row.rawCell);
    if (norms.length > 0) {
      for (const r of norms) {
        if (seenIpa.has(r.ipa)) continue;
        seenIpa.add(r.ipa);
        readings.push({
          ...r,
          note: row.rowNote && !r.note.includes(row.rowNote) ? (r.note ? `${row.rowNote}；${r.note}` : row.rowNote) : r.note,
        });
      }
    } else {
      readings.push({
        ipa: row.rawCell,
        raw: row.rawCell,
        toneClass: '',
        toneName: '',
        variantTag: '',
        note: probe.probeReason || '原始条目（未转可合成 IPA）',
      });
    }
  }

  remoteProbeCache.set(item.langKey, {
    synthTier: probe.synthTier,
    probeReason: probe.probeReason,
    isToneless: probe.isToneless,
    wordCount: parsedRows.length,
    isMicro: parsedRows.length > 0 && parsedRows.length < 500,
  });

  const publicMeta = toPublicRemoteMeta(item);
  return {
    item: {
      ...publicMeta,
      readings,
      rawCell: rawCells.join(' / '),
    },
    variants,
    sourceUrl: url,
    mirrorLabel,
  };
}

export function clearRemoteMcpCacheForTests(): void {
  indexedRows = [];
  indexedByKey = new Map();
  indexMeta = null;
  indexInFlight = null;
  bidirectionalVariantsPromise = null;
  remoteProbeCache.clear();
  remoteTsvCache.clear();
  tsvInFlight.clear();
}
