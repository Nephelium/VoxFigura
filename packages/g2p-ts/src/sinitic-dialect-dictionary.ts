/**
 * Offline Sinitic Dialect Dictionaries (`public/vocal-tract/assets/sinitic-dialects-v1/`).
 *
 * Every `.tsv.gz` shard on disk maintains a single explicit open-source license (CC0-1.0, MIT,
 * CC-BY-4.0, or isolated GPLv3 §5 Mere Aggregation CC-BY-SA-4.0 runtime shards).
 * See `public/vocal-tract/assets/sinitic-dialects-v1/manifest.json` & `THIRD_PARTY.md`.
 */

export type SiniticDialectId =
  | 'nan-tw'
  | 'hak-mh'
  | 'yue-nn'
  | 'csp-nn'
  | 'beida-18'
  | 'wuu-nb'
  | 'cdo-fz-1929'
  | 'wuu-sh'
  | 'nan-tc'
  | 'cdo-fz'
  | 'cpx-pt'
  | 'hak-mx'
  | 'hsn-cs'
  | 'cjy-ty'
  | 'mnp-jo'
  | 'gan-nc'
  | 'luh-lz'
  | 'cmn-cd'
  | 'beida-zihui'
  | 'liu-19';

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
    id: 'yue-nn',
    dictId: 'builtin:dia-yue-nn',
    name: '南宁白话 · 单字读音总表',
    shortLabel: '南宁白话',
    tier: 1,
    license: 'MIT',
    catalogOnly: false,
    description: '取自 LeiMaau《南宁话单字和词汇读音快速查询手册》（MIT），跨十余部文献审定，含心母清边擦音 [ɬ] 与按通用字表分级排序的多音。',
    phonologyNote: '单字客观读音表；含清边擦音 [ɬ]，可切换 VTL 2.4 进行气阻微调。',
    defaultAliases: ['南宁白话'],
    shards: ['yue-nn.tsv.gz'],
  },
  {
    id: 'csp-nn',
    dictId: 'builtin:dia-csp-nn',
    name: '南宁亭子平话 · 单字读音总表',
    shortLabel: '南宁平话',
    tier: 1,
    license: 'MIT',
    catalogOnly: false,
    description: '取自 LeiMaau 南宁亭子平话单字读音总表（MIT），保留桂南平话心母 [ɬ] 及阴平 53 / 阴去 55 等声调特征。',
    phonologyNote: '桂南平话代表点单字读音表；含 [ɬ] 特征。',
    defaultAliases: ['南宁平话', '平话'],
    shards: ['csp-nn.tsv.gz'],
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
  {
    id: 'wuu-nb',
    dictId: 'builtin:dia-wuu-nb',
    name: '宁波吴语 · 甬江话单字表',
    shortLabel: '宁波吴语',
    tier: 2,
    license: 'CC BY 4.0',
    catalogOnly: false,
    description: '取自 Shin Zoqchiuq 甬江话字表（ionkaon/dictionary `字表.tsv`，CC BY 4.0，严格排除 `詞表.tsv` 并剥离原书页码），采用独立规则转换为带五度调值与裸 ʔ 的宁波老三区单字 IPA。',
    phonologyNote: '单字本调参考（不含句中广用式连读变调与词首清音浊流弛声控制）。',
    defaultAliases: ['宁波话', '宁波吴语'],
    shards: ['wuu-nb.tsv.gz'],
  },
  {
    id: 'cdo-fz-1929',
    dictId: 'builtin:dia-cdo-fz-1929',
    name: '福州闽东语 · 1929 老派单字音表',
    shortLabel: '福州老派',
    tier: 2,
    license: 'MIT + 1929 全球公版',
    catalogOnly: false,
    description: '取自 only3km/ciklinbekin 1929 年 Maclay & Baldwin《福州方言字典》第 3 版字表（`DFDCharacters.txt`，MIT + 全球公版，严格排除 2001 校注本），含紧松韵母交替与 -ʔ 入声。',
    phonologyNote: '反映清末民初老派福州单字音系（不含现代福州话连读变韵与后字声母类化）。',
    defaultAliases: ['福州老派'],
    shards: ['cdo-fz-1929.tsv.gz'],
  },
  {
    id: 'wuu-sh',
    dictId: 'builtin:dia-wuu-sh',
    name: '上海吴语 · Wiktionary 补位词表',
    shortLabel: '上海话',
    tier: 2,
    license: 'CC BY-SA 4.0 (WikiPron 独立聚合分片)',
    catalogOnly: false,
    description: '取自英语维基词典 / WikiPron 上海吴语 IPA 词表（CC BY-SA 4.0 独立数据分片），含约 1.4 万条直出 IPA 与五度调值。',
    phonologyNote: '以单字引用调为主且浊塞音采用宽式 b/d/ɡ，未包含上海话左主导广用式连读调型与弛声切换。',
    defaultAliases: ['上海话', '沪语', '吴语'],
    shards: ['wuu-sh.tsv.gz'],
  },
  {
    id: 'nan-tc',
    dictId: 'builtin:dia-nan-tc',
    name: '潮汕话 · Wiktionary 补位词表',
    shortLabel: '潮汕话',
    tier: 2,
    license: 'CC BY-SA 4.0 (WikiPron 独立聚合分片)',
    catalogOnly: false,
    description: '取自英语维基词典 / WikiPron 潮州/潮汕 IPA 词表（CC BY-SA 4.0 独立数据分片），部分多字词条保留连读变调记号并已转为标准本调(连读调)格式。',
    phonologyNote: '鼻化元音与三套塞音韵尾较密集，可结合 VTL 2.4 调节鼻腔参数。',
    defaultAliases: ['潮汕话', '潮州话'],
    shards: ['nan-tc.tsv.gz'],
  },
  {
    id: 'cdo-fz',
    dictId: 'builtin:dia-cdo-fz',
    name: '福州话 · Wiktionary 补位词表',
    shortLabel: '福州话',
    tier: 2,
    license: 'CC BY-SA 4.0 (WikiPron 独立聚合分片)',
    catalogOnly: false,
    description: '取自英语维基词典 / WikiPron 现代福州话 IPA 词表（CC BY-SA 4.0 独立数据分片），约 9 千条词条与变调读音。',
    phonologyNote: '词典内已录词条包含表面连读结果，未录散字连拼时不含自动声母类化。',
    defaultAliases: ['福州话', '闽东语'],
    shards: ['cdo-fz.tsv.gz'],
  },
  {
    id: 'cpx-pt',
    dictId: 'builtin:dia-cpx-pt',
    name: '莆仙话 · Wiktionary 补位词表',
    shortLabel: '莆仙话',
    tier: 2,
    license: 'CC BY-SA 4.0 (WikiPron 独立聚合分片)',
    catalogOnly: false,
    description: '取自英语维基词典 / WikiPron 莆田莆仙话 IPA 词表（CC BY-SA 4.0 独立数据分片），约 8.7 千条。',
    phonologyNote: '含清边擦音 [ɬ] 与喉塞入声，自由拼接暂不含自动声母类化。',
    defaultAliases: ['莆田话', '莆仙话'],
    shards: ['cpx-pt.tsv.gz'],
  },
  {
    id: 'hak-mx',
    dictId: 'builtin:dia-hak-mx',
    name: '梅县客家话 · Wiktionary 补位词表',
    shortLabel: '梅县客语',
    tier: 2,
    license: 'CC BY-SA 4.0 (WikiPron 独立聚合分片)',
    catalogOnly: false,
    description: '取自英语维基词典 / WikiPron 梅县客家话 IPA 词表（CC BY-SA 4.0 独立数据分片，已将 z̩ 清洗为舌尖元音 ɿ）。',
    phonologyNote: '可与第一梯队梅惠客家话互补对照。',
    defaultAliases: ['梅县客语'],
    shards: ['hak-mx.tsv.gz'],
  },
  {
    id: 'hsn-cs',
    dictId: 'builtin:dia-hsn-cs',
    name: '长沙湘语 · Wiktionary 补位词表',
    shortLabel: '长沙湘语',
    tier: 2,
    license: 'CC BY-SA 4.0 (WikiPron 独立聚合分片)',
    catalogOnly: false,
    description: '取自英语维基词典 / WikiPron 长沙新湘语 IPA 词表（CC BY-SA 4.0 独立数据分片），约 6.1 千条。',
    phonologyNote: '保留长沙 6 调及入声低降/中升特征。',
    defaultAliases: ['长沙话', '湘语'],
    shards: ['hsn-cs.tsv.gz'],
  },
  {
    id: 'cjy-ty',
    dictId: 'builtin:dia-cjy-ty',
    name: '太原晋语 · Wiktionary 补位词表',
    shortLabel: '太原晋语',
    tier: 2,
    license: 'CC BY-SA 4.0 (WikiPron 独立聚合分片)',
    catalogOnly: false,
    description: '取自英语维基词典 / WikiPron 太原晋语 IPA 词表（CC BY-SA 4.0 独立数据分片，已清洗舌尖元音并规范连读调与裸 ʔ）。',
    phonologyNote: '包含分音词与阴阳入声 ʔ 韵尾特征。',
    defaultAliases: ['太原话', '晋语'],
    shards: ['cjy-ty.tsv.gz'],
  },
  {
    id: 'mnp-jo',
    dictId: 'builtin:dia-mnp-jo',
    name: '建瓯闽北语 · Wiktionary 补位词表',
    shortLabel: '建瓯闽北',
    tier: 2,
    license: 'CC BY-SA 4.0 (WikiPron 独立聚合分片)',
    catalogOnly: false,
    description: '取自英语维基词典 / WikiPron 建瓯闽北语 IPA 词表（CC BY-SA 4.0 独立数据分片），约 3.6 千条。',
    phonologyNote: '反映建瓯音系调值特征，词表未收字将严格标缺。',
    defaultAliases: ['建瓯话', '闽北语'],
    shards: ['mnp-jo.tsv.gz'],
  },
  {
    id: 'gan-nc',
    dictId: 'builtin:dia-gan-nc',
    name: '南昌赣语 · Wiktionary 补位词表',
    shortLabel: '南昌赣语',
    tier: 2,
    license: 'CC BY-SA 4.0 (WikiPron 独立聚合分片)',
    catalogOnly: false,
    description: '取自英语维基词典 / WikiPron 南昌赣语 IPA 词表（CC BY-SA 4.0 独立数据分片，已清洗舌尖元音与 -t̚/-k̚ 韵尾）。',
    phonologyNote: '包含全浊送气与 -t/-k 入声韵尾。',
    defaultAliases: ['南昌话', '赣语'],
    shards: ['gan-nc.tsv.gz'],
  },
  {
    id: 'luh-lz',
    dictId: 'builtin:dia-luh-lz',
    name: '雷州闽语 · Wiktionary 补位词表',
    shortLabel: '雷州闽语',
    tier: 2,
    license: 'CC BY-SA 4.0 (WikiPron 独立聚合分片)',
    catalogOnly: false,
    description: '取自英语维基词典 / WikiPron 雷州话 IPA 词表（CC BY-SA 4.0 独立数据分片），约 1.9 千条。',
    phonologyNote: '部分浊塞擦音与鼻化特征可结合 VTL 2.4 参数细调。',
    defaultAliases: ['雷州话'],
    shards: ['luh-lz.tsv.gz'],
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
    id: 'beida-zihui',
    dictId: 'builtin:dia-beida-zihui',
    name: '十八方言单字对比 · 北大方音字汇',
    shortLabel: '方音字汇',
    tier: 1,
    license: 'CC BY 4.0',
    catalogOnly: true,
    description: '源自北京大学 (1962)《汉语方音字汇》CLDF 数据集（lexibank/beidazihui，CC BY 4.0），收录汉口（武汉）、苏州、温州、成都、北京、济南、西安、太原、扬州、双峰、长沙、南昌、梅县、广州、厦门、潮州、福州共 18 地点约 550 核心单字 IPA 与五度调值。',
    phonologyNote: '多方言单字对比沙盒（仅限词典管理页检索对比、单条试听与发送至合成，不参与自由整句自动转写）。',
    defaultAliases: [],
    shards: ['beida-zihui.tsv.gz'],
  },
  {
    id: 'liu-19',
    dictId: 'builtin:dia-liu-19',
    name: '十九方言核心词 · 现代方言特征词集',
    shortLabel: '十九方言核心词',
    tier: 1,
    license: 'CC BY 4.0',
    catalogOnly: true,
    description: '源自刘俐李等 (2007)《现代汉语方言核心词·特征词集》CLDF 数据集（lexibank/liusinitic，CC BY 4.0），覆盖南京、哈尔滨（东北）、苏州、温州、成都、荣成、绩溪、娄底、桂林等 19 地点约 204 核心词带调 IPA。',
    phonologyNote: '多方言核心词对比沙盒（仅限词典管理页检索对比、单条试听与发送至合成，不参与自由整句自动转写）。',
    defaultAliases: [],
    shards: ['liu-19.tsv.gz'],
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
  const chars = Array.from(hanRun);
  const resolved: string[][] = new Array(chars.length);
  let i = 0;
  while (i < chars.length) {
    let matchedLen = 0;
    const maxLen = Math.min(lexicon.maxWordLen, chars.length - i);
    for (let len = maxLen; len >= 2; len--) {
      const slice = chars.slice(i, i + len).join('');
      const hit = lexicon.words.get(slice);
      if (hit && hit.length === len) {
        matchedLen = len;
        for (let k = 0; k < len; k++) {
          const ch = chars[i + k];
          const primaryList = hit[k];
          const alts = lexicon.chars.get(ch) ?? [];
          resolved[i + k] = [...primaryList, ...alts.filter((a) => !primaryList.includes(a))];
        }
        break;
      }
    }
    if (matchedLen > 0) {
      i += matchedLen;
    } else {
      const ch = chars[i];
      resolved[i] = [...(lexicon.chars.get(ch) ?? [])];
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
