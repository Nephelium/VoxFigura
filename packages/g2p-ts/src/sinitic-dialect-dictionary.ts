/**
 * Offline Sinitic Dialect Dictionaries (`public/vocal-tract/assets/sinitic-dialects-v1/`).
 *
 * Every `.tsv.gz` shard on disk maintains a single explicit open-source license (CC0-1.0, MIT,
 * CC-BY-4.0, or isolated GPLv3 §5 Mere Aggregation CC-BY-SA-4.0 runtime shards).
 * See `public/vocal-tract/assets/sinitic-dialects-v1/manifest.json` & `THIRD_PARTY.md`.
 */

import { zhScriptFallbackChars, zhScriptFallbackWords } from './zh-fold.ts';

export type SiniticDialectId =
  | 'nan-tw'
  | 'hak-mh'
  | 'cmn-cd'
  | 'wuu-sh'
  | 'beida-18';

export const LEGACY_SINITIC_DIALECT_FALLBACKS: Readonly<Record<string, SiniticDialectId | null>> = {
  'hak-mx': 'hak-mh',
  'yue-nn': null,
  'csp-nn': null,
  'wuu-nb': null,
  'cdo-fz-1929': null,
  'nan-tc': null,
  'cdo-fz': null,
  'cpx-pt': null,
  'hsn-cs': null,
  'cjy-ty': null,
  'mnp-jo': null,
  'gan-nc': null,
  'luh-lz': null,
  'beida-zihui': null,
  'liu-19': null,
};

export function resolveLegacySiniticDialectId(rawId: string | undefined): SiniticDialectId | null {
  if (!rawId) return null;
  const trimmed = rawId.startsWith('builtin:dia-') ? rawId.slice('builtin:dia-'.length) : rawId;
  if (
    trimmed === 'nan-tw' ||
    trimmed === 'hak-mh' ||
    trimmed === 'cmn-cd' ||
    trimmed === 'wuu-sh' ||
    trimmed === 'beida-18'
  ) {
    return trimmed;
  }
  return Object.hasOwn(LEGACY_SINITIC_DIALECT_FALLBACKS, trimmed)
    ? LEGACY_SINITIC_DIALECT_FALLBACKS[trimmed]
    : null;
}

export interface SiniticDialectMeta {
  readonly id: SiniticDialectId;
  readonly dictId: string;
  readonly name: string;
  readonly shortLabel: string;
  readonly tier: 1 | 2;
  readonly license: string;
  readonly catalogOnly: boolean;
  readonly description: string;
  readonly phonologyNote: string;
  readonly defaultAliases: readonly string[];
  readonly shards: readonly string[];
}

export const SINITIC_DIALECT_SCHEMES: readonly SiniticDialectMeta[] = [
  {
    id: 'nan-tw',
    dictId: 'builtin:dia-nan-tw',
    name: '台湾闽南语 · iTaigi + 台华线顶',
    shortLabel: '台湾闽南语',
    tier: 1,
    license: 'CC0-1.0 (iTaigi) + CC BY-SA 4.0 (台华线顶 · 独立聚合分片)',
    catalogOnly: false,
    description: '合并 ChhoeTaigi #7 iTaigi（CC0）与 #1 台华线顶对照典（CC BY-SA 4.0），采用台罗转窄式 IPA 与词内右主导连读变调（阳平 24→33、-h 变调同步去 ʔ）。',
    phonologyNote: '台湾通行腔；词表多字词按连字符界自带连读变调，自由散字仅按单字本调拼接，强鼻化元音可配合 VTL 2.4 微调 VO。',
    defaultAliases: ['闽南语', '台语', '台湾闽南语'],
    shards: ['nan-tw-taihoa.tsv.gz', 'nan-tw-itaigi.tsv.gz'],
  },
  {
    id: 'hak-mh',
    dictId: 'builtin:dia-hak-mh',
    name: '客家话 · 梅惠客家话词表',
    shortLabel: '梅惠客语',
    tier: 1,
    license: 'CC BY-SA 4.0 (独立聚合分片)',
    catalogOnly: false,
    description: '取自薪典梅惠客家话原始字词表（CC BY-SA 4.0，含 2.5 万单字与 7.8 千词条，排除 dist/ 混库），区分 6 调单字与 8 调槽词条并保留舌叶音 t͡ʃ/t͡ʃʰ/ʃ 与 -p/-t/-k 闭塞入声。',
    phonologyNote: '六调清晰、极少跨词变韵，音系最接近 M33/JD2 训练流形。',
    defaultAliases: ['客家话', '梅惠客语'],
    shards: ['hak-mh.tsv.gz'],
  },
  {
    id: 'wuu-sh',
    dictId: 'builtin:dia-wuu-sh',
    name: '上海吴语 · 常用词连读变调词表',
    shortLabel: '上海话',
    tier: 1,
    license: 'CC BY-SA 4.0 (WikiPron 独立聚合分片)',
    catalogOnly: false,
    description: '取自英语维基词典 / WikiPron 上海吴语 IPA 词表（CC BY-SA 4.0 独立数据分片），收录约 4.8 千单字与 1.4 万带左主导连读调多字词（如上海 [zɑ̃˨˨ he˦˦]）。',
    phonologyNote: '词典已收录的多字词汇保留上海话左主导广用式表层连读调；词表外自由散字按单字宽式浊音与单字引用调拼接。',
    defaultAliases: ['上海话', '沪语', '吴语'],
    shards: ['wuu-sh.tsv.gz'],
  },
  {
    id: 'cmn-cd',
    dictId: 'builtin:dia-cmn-cd',
    name: '四川话 · 成都蜀拼词表',
    shortLabel: '四川成都话',
    tier: 1,
    license: 'GPL-3.0',
    catalogOnly: false,
    description: '取自社区维护的四川话通用拼音（Papnas/shupin，GPL-3.0，约 1.9 万条带调单字与常用词），依 shupin_cendu 方案完成入派阳平、平翘合流与 hu→fu 规则转写并标定五度调值（55/21/53/213）。',
    phonologyNote: '成都主流音系：全浊入声与古清入合并派入阳平 21，保留见系细音腭化与舌尖元音 [ɿ]。',
    defaultAliases: ['四川话', '成都话'],
    shards: ['cmn-cd.tsv.gz'],
  },
  {
    id: 'beida-18',
    dictId: 'builtin:dia-beida-18',
    name: '十八方言对比 · 北大汉语方言词汇',
    shortLabel: '北大18方言',
    tier: 1,
    license: 'CC BY 4.0',
    catalogOnly: true,
    description: '源自北京大学 (1964)《汉语方言词汇》CLDF 数据集（lexibank/beidasinitic，CC BY 4.0），收录北京、成都、苏州、温州、长沙、南昌、梅县、广州、厦门、潮州、福州等 18 点 905 核心词 IPA。',
    phonologyNote: '多方言对比研究沙盒（仅限词典管理页检索对比、单条试听与发送至合成，不参与自由整句自动转写）。',
    defaultAliases: [],
    shards: ['beida-18.tsv.gz'],
  },
] as const;

const SCHEME_META_BY_ID = new Map<SiniticDialectId, SiniticDialectMeta>(
  SINITIC_DIALECT_SCHEMES.map((s) => [s.id, s]),
);

export function isSiniticDialectId(value: unknown): value is SiniticDialectId {
  return typeof value === 'string' && SCHEME_META_BY_ID.has(value as SiniticDialectId);
}

export function getSiniticDialectMeta(id: SiniticDialectId): SiniticDialectMeta | undefined {
  return SCHEME_META_BY_ID.get(id);
}

export function siniticDialectFromDictId(dictId: string | undefined): SiniticDialectId | null {
  if (!dictId || !dictId.startsWith('builtin:dia-')) return null;
  const candidate = dictId.slice('builtin:dia-'.length);
  return isSiniticDialectId(candidate) ? candidate : null;
}

export interface SiniticDialectRowRecord {
  readonly word: string;
  readonly ipas: readonly string[];
  readonly note: string;
}

export interface SiniticDialectLexicon {
  readonly id: SiniticDialectId;
  readonly meta: SiniticDialectMeta;
  readonly catalogOnly: boolean;
  readonly entries: ReadonlyMap<string, SiniticDialectRowRecord>;
  readonly words: ReadonlyMap<string, readonly (readonly string[])[]>;
  readonly chars: ReadonlyMap<string, readonly string[]>;
  readonly orderedKeys: readonly string[];
  readonly maxWordLen: number;
}

const DEFAULT_BASE_URL = (
  (typeof import.meta !== 'undefined' ? (import.meta as { env?: { BASE_URL?: string } }).env?.BASE_URL : undefined) || '/'
).replace(/\/?$/, '/');

function normalizeBaseUrl(baseUrl?: string): string {
  return (baseUrl ?? DEFAULT_BASE_URL).replace(/\/?$/, '/');
}

const lexiconCache = new Map<string, SiniticDialectLexicon>();
const lexiconInFlight = new Map<string, Promise<SiniticDialectLexicon>>();

async function readGzipText(fileName: string, baseUrl?: string): Promise<string> {
  const isNodeLike =
    typeof process !== 'undefined' &&
    Boolean(process.versions?.node) &&
    typeof window === 'undefined';

  if (isNodeLike) {
    const [{ readFile }, { resolve }, { gunzipSync }] = await Promise.all([
      import(/* @vite-ignore */ 'node:fs/promises'),
      import(/* @vite-ignore */ 'node:path'),
      import(/* @vite-ignore */ 'node:zlib'),
    ]);
    const candidates = [
      resolve(process.cwd(), 'public/vocal-tract/assets/sinitic-dialects-v1', fileName),
      resolve(process.cwd(), '..', '..', 'public/vocal-tract/assets/sinitic-dialects-v1', fileName),
      resolve(process.cwd(), 'vocal-tract/assets/sinitic-dialects-v1', fileName),
    ];
    for (const file of candidates) {
      try {
        const buf = await readFile(file);
        return (buf[0] === 31 && buf[1] === 139 ? gunzipSync(buf) : buf).toString('utf8');
      } catch {
        // Try next candidate path.
      }
    }
  }
  const normalizedBase = normalizeBaseUrl(baseUrl);
  const url = `${normalizedBase}vocal-tract/assets/sinitic-dialects-v1/${fileName}`;
  const response = await fetch(url, { signal: AbortSignal.timeout(30_000) });
  if (!response.ok) throw new Error(`Sinitic dialect HTTP ${response.status} (${fileName})`);
  const blob = await response.blob();
  const header = new Uint8Array(await blob.slice(0, 2).arrayBuffer());
  return header[0] === 31 && header[1] === 139
    ? await new Response(blob.stream().pipeThrough(new DecompressionStream('gzip'))).text()
    : await blob.text();
}

const PURE_HAN_RE = /^[\p{Script=Han}]+$/u;

function buildLexiconFromShards(meta: SiniticDialectMeta, tsvTexts: readonly string[]): SiniticDialectLexicon {
  const entries = new Map<string, { word: string; ipas: string[]; notes: string[] }>();
  const words = new Map<string, string[][]>();
  const chars = new Map<string, string[]>();
  const orderedKeys: string[] = [];
  let maxWordLen = 1;

  for (const tsv of tsvTexts) {
    for (const line of tsv.split(/\r?\n/u)) {
      if (!line) continue;
      const parts = line.split('\t');
      const word = (parts[0] ?? '').trim();
      const rawIpas = (parts[1] ?? '').split('|').map((s) => s.trim()).filter(Boolean);
      const note = (parts[2] ?? '').trim();
      if (!word || !rawIpas.length) continue;

      let rec = entries.get(word);
      if (!rec) {
        rec = { word, ipas: [], notes: [] };
        entries.set(word, rec);
        orderedKeys.push(word);
      }
      for (const ipa of rawIpas) {
        if (!rec.ipas.includes(ipa)) rec.ipas.push(ipa);
      }
      if (note && !rec.notes.includes(note) && rec.notes.length < 3) {
        rec.notes.push(note);
      }

      if (meta.catalogOnly) continue;
      if (!PURE_HAN_RE.test(word)) continue;
      const hanChars = Array.from(word);
      if (hanChars.length === 1) {
        let arr = chars.get(word);
        if (!arr) {
          arr = [];
          chars.set(word, arr);
        }
        for (const ipa of rawIpas) {
          if (!/\s/u.test(ipa) && !arr.includes(ipa)) arr.push(ipa);
        }
      } else {
        const perChar: string[][] = Array.from({ length: hanChars.length }, () => []);
        let validMulti = false;
        for (const ipa of rawIpas) {
          const syls = ipa.split(/\s+/u).filter(Boolean);
          if (syls.length !== hanChars.length) continue;
          validMulti = true;
          for (let k = 0; k < hanChars.length; k++) {
            if (!perChar[k].includes(syls[k])) perChar[k].push(syls[k]);
          }
        }
        if (validMulti) {
          maxWordLen = Math.max(maxWordLen, hanChars.length);
          const existing = words.get(word);
          if (!existing) {
            words.set(word, perChar);
          } else {
            for (let k = 0; k < hanChars.length; k++) {
              for (const s of perChar[k]) {
                if (!existing[k].includes(s)) existing[k].push(s);
              }
            }
          }
        }
      }
    }
  }

  const finalEntries = new Map<string, SiniticDialectRowRecord>();
  for (const [k, v] of entries.entries()) {
    finalEntries.set(k, {
      word: v.word,
      ipas: v.ipas,
      note: v.notes.join('；'),
    });
  }

  return {
    id: meta.id,
    meta,
    catalogOnly: meta.catalogOnly,
    entries: finalEntries,
    words,
    chars,
    orderedKeys,
    maxWordLen,
  };
}

export async function loadSiniticDialectDictionary(
  dialectId: SiniticDialectId,
  baseUrl?: string,
): Promise<SiniticDialectLexicon> {
  const normalizedBase = normalizeBaseUrl(baseUrl);
  const key = `${dialectId}:${normalizedBase}`;
  const cached = lexiconCache.get(key);
  if (cached) return cached;
  const pending = lexiconInFlight.get(key);
  if (pending) return pending;

  const meta = SCHEME_META_BY_ID.get(dialectId);
  if (!meta) {
    throw new Error(`Unknown Sinitic dialect id: ${dialectId}`);
  }

  const task = Promise.all(meta.shards.map((shard) => readGzipText(shard, normalizedBase)))
    .then((texts) => {
      const lex = buildLexiconFromShards(meta, texts);
      lexiconCache.set(key, lex);
      return lex;
    })
    .finally(() => {
      lexiconInFlight.delete(key);
    });
  lexiconInFlight.set(key, task);
  return task;
}

export function isSiniticDialectDictionaryLoaded(dialectId: SiniticDialectId, baseUrl?: string): boolean {
  return lexiconCache.has(`${dialectId}:${normalizeBaseUrl(baseUrl)}`);
}

export function getCachedSiniticDialectDictionary(
  dialectId: SiniticDialectId,
  baseUrl?: string,
): SiniticDialectLexicon | undefined {
  return lexiconCache.get(`${dialectId}:${normalizeBaseUrl(baseUrl)}`);
}

/**
 * Resolve ordered IPA choices per Han character in a contiguous Han run:
 * applies greedy longest-match over multi-character lexical entries first (preserving in-word sandhi)
 * and falls back to per-character citation readings. Returns `[]` for characters absent from the
 * dialect lexicon (never falls back to Mandarin).
 */
export function lookupSiniticDialectHanRun(
  hanRun: string,
  lexicon: SiniticDialectLexicon,
): readonly (readonly string[])[] {
  if (lexicon.catalogOnly) {
    return Array.from(hanRun, () => []);
  }
  const lookupWord = (slice: string) => {
    const direct = lexicon.words.get(slice);
    if (direct && direct.length === [...slice].length) return direct;
    for (const alt of zhScriptFallbackWords(slice)) {
      const hit = lexicon.words.get(alt);
      if (hit && hit.length === [...slice].length) return hit;
    }
    return undefined;
  };
  const lookupChar = (ch: string): string[] => {
    const direct = lexicon.chars.get(ch);
    if (direct && direct.length > 0) return [...direct];
    const out: string[] = [];
    const seen = new Set<string>();
    for (const altCh of zhScriptFallbackChars(ch)) {
      const alts = lexicon.chars.get(altCh);
      if (!alts) continue;
      for (const ipa of alts) {
        if (!seen.has(ipa)) {
          seen.add(ipa);
          out.push(ipa);
        }
      }
    }
    return out;
  };
  const chars = Array.from(hanRun);
  const resolved: string[][] = new Array(chars.length);
  let i = 0;
  while (i < chars.length) {
    let matchedLen = 0;
    const maxLen = Math.min(lexicon.maxWordLen, chars.length - i);
    for (let len = maxLen; len >= 2; len--) {
      const slice = chars.slice(i, i + len).join('');
      const hit = lookupWord(slice);
      if (hit && hit.length === len) {
        matchedLen = len;
        for (let k = 0; k < len; k++) {
          const ch = chars[i + k];
          const primaryList = hit[k];
          const alts = lookupChar(ch);
          resolved[i + k] = [...primaryList, ...alts.filter((a) => !primaryList.includes(a))];
        }
        break;
      }
    }
    if (matchedLen > 0) {
      i += matchedLen;
    } else {
      const ch = chars[i];
      resolved[i] = lookupChar(ch);
      i += 1;
    }
  }
  return resolved;
}

export function listSiniticDialectCatalogEntries(
  lexicon: SiniticDialectLexicon,
): readonly SiniticDialectRowRecord[] {
  return lexicon.orderedKeys
    .map((k) => lexicon.entries.get(k))
    .filter((row): row is SiniticDialectRowRecord => Boolean(row));
}
