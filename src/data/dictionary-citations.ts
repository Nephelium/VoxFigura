import {
  HISTORICAL_CHINESE_SCHEMES,
  SINITIC_DIALECT_SCHEMES,
  type HistoricalChineseSchemeId,
  type MappingStandard,
  type SiniticDialectId,
} from '@vocalcut/g2p';
import {
  BUILTIN_FULL_CANTONESE_ID,
  BUILTIN_KOREAN_ID,
  hasDefaultDictionaryAliases,
} from './dictionary-registry';
import type { SavedDialect } from './dialect-user-library';
import { METHOD_REFERENCES, type MethodReference } from './references';
import type { UserLexiconBook } from './user-lexicon';

export interface DictionaryCitationItem {
  id: string;
  title: string;
  authors: string;
  license: string;
  citation: string;
  note: string;
  links: Array<{ label: string; url: string }>;
}

export interface DictionaryCitationBundle {
  summary: string;
  licenseBadge: string;
  originNote: string;
  items: DictionaryCitationItem[];
}

const REFERENCE_BY_ID = new Map<string, MethodReference>(
  METHOD_REFERENCES.map((ref) => [ref.id, ref]),
);

const URL_LABEL_MAP: Readonly<Record<string, string>> = {
  repo: '仓库',
  repository: '仓库',
  web_lookup: '在线查字',
  license: '许可',
  license_local: '随包许可文本',
  license_cc0: 'CC0 许可',
  license_bysa: 'CC BY-SA 许可',
  license_mit: 'MIT 许可',
  license_apache: 'Apache-2.0 许可',
  aggregation_notice: '聚合说明',
  doi: 'DOI',
  paper: '论文',
  official_site: '官方主页',
  book_uhpress: '出版社主页',
  model_card: '词典说明',
  release: '发布页',
  releases: '官方发布页',
  open_jtalk: 'Open JTalk',
  unihan: 'Unihan',
  opencc: 'OpenCC',
  tshet_uinh_data: 'tshet-uinh-data',
  tshet_uinh_examples: 'tshet-uinh-examples',
  obsolete_examples: 'obsolete-romanizations-examples',
  rime_tupa: 'rime-tupa',
  high_tang_note: '盛唐说明',
  n_song_note: '北宋说明',
  msoeg_v8: 'msoeg V8',
  polyhedron_wiki: '古韵拼音条目',
  coblin_doi: 'Coblin 专著 DOI',
  作者网站: '作者主页',
  方案全文: '方案全文',
  批准日期依据: '批准依据',
  修訂本: '重编国语辞典',
  異體字字典: '异体字字典',
  论文DOI: '论文 DOI',
  zenodo: 'Zenodo',
  phonetictoolbox: 'PhoneticToolbox',
  'phonetictoolbox.com': 'PhoneticToolbox',
  github: 'GitHub',
};

function mapRefItem(refId: string, noteOverride?: string): DictionaryCitationItem | null {
  const ref = REFERENCE_BY_ID.get(refId);
  if (!ref) return null;
  const links: Array<{ label: string; url: string }> = [];
  for (const [k, url] of Object.entries(ref.urls ?? {})) {
    if (!url || !/^https?:\/\//iu.test(url)) continue;
    links.push({ label: URL_LABEL_MAP[k] ?? k, url });
  }
  return {
    id: ref.id,
    title: ref.title,
    authors: ref.authors,
    license: ref.license,
    citation: ref.citation,
    note: noteOverride ?? ref.reference_note,
    links,
  };
}

function collectRefItems(ids: readonly string[]): DictionaryCitationItem[] {
  const seen = new Set<string>();
  const out: DictionaryCitationItem[] = [];
  for (const id of ids) {
    if (seen.has(id)) continue;
    seen.add(id);
    const item = mapRefItem(id);
    if (item) out.push(item);
  }
  return out;
}

const HISTORICAL_CITATION_IDS: Readonly<Record<HistoricalChineseSchemeId, readonly string[]>> = {
  pboc: ['DATA-PBOC-XTEXT', 'DATA-NK2028-TSHET-UINH', 'DATA-OPENCC'],
  'sagart2019-oc': ['DATA-LEXIBANK-SAGARTST', 'REF-SAGART-PNAS-2019', 'DATA-OPENCC'],
  'schuessler-oc': ['DATA-SCHUESSLER-CLDF', 'REF-SCHUESSLER-ABC-2007', 'DATA-OPENCC'],
  'wangli-oc': ['DATA-NK2028-TSHET-UINH', 'DATA-SHUOWENJIEZI', 'REF-WANGLI-HYSS-1957', 'DATA-OPENCC'],
  'lifangkuei-oc': ['DATA-NK2028-TSHET-UINH', 'DATA-SHUOWENJIEZI', 'REF-LIFANGKUEI-SGY-1971', 'DATA-OPENCC'],
  'zhengzhang-oc': ['DATA-NK2028-TSHET-UINH', 'DATA-SHUOWENJIEZI', 'REF-ZHENGZHANG-SGYX-2003', 'DATA-OPENCC'],
  'schuessler-lhan': ['DATA-SCHUESSLER-CLDF', 'REF-SCHUESSLER-ABC-2007', 'DATA-OPENCC'],
  unt: ['DATA-NK2028-TSHET-UINH', 'REF-UNT-QIEYUN-2026', 'DATA-OPENCC'],
  msoeg: ['DATA-NK2028-TSHET-UINH', 'REF-MSOEG-POLYHEDRON-MC', 'DATA-OPENCC'],
  polyhedron: ['DATA-NK2028-TSHET-UINH', 'REF-MSOEG-POLYHEDRON-MC', 'DATA-OPENCC'],
  zhengzhang: ['DATA-NK2028-TSHET-UINH', 'REF-ZHENGZHANG-SGYX-2003', 'DATA-OPENCC'],
  panwuyun: ['DATA-NK2028-TSHET-UINH', 'REF-PANWUYUN-HYGYSC-2023', 'DATA-OPENCC'],
  wangli: ['DATA-NK2028-TSHET-UINH', 'REF-WANGLI-HYSS-1957', 'DATA-OPENCC'],
  karlgren: ['DATA-NK2028-TSHET-UINH', 'REF-KARLGREN-GSR-1957', 'DATA-OPENCC'],
  'high-tang': ['DATA-NK2028-TSHET-UINH', 'REF-UNT-QIEYUN-2026', 'DATA-OPENCC'],
  'mid-tang': ['DATA-NK2028-TSHET-UINH', 'REF-UNT-QIEYUN-2026', 'DATA-OPENCC'],
  'n-song': ['DATA-NK2028-TSHET-UINH', 'REF-UNT-QIEYUN-2026', 'DATA-OPENCC'],
  mongol: ['DATA-NK2028-TSHET-UINH', 'REF-ZHONGYUAN-YINYUN', 'DATA-OPENCC'],
  zhongyuan: ['DATA-NK2028-TSHET-UINH', 'REF-ZHONGYUAN-YINYUN', 'DATA-OPENCC'],
  onp: ['DATA-NK2028-TSHET-UINH', 'REF-ZHONGYUAN-YINYUN', 'DATA-OPENCC'],
};

const SINITIC_CITATION_IDS: Readonly<Record<SiniticDialectId, readonly string[]>> = {
  'nan-tw': ['DATA-CHHOETAIGI', 'DATA-OPENCC'],
  'hak-mh': ['DATA-SYNDICT-HAKKA', 'DATA-OPENCC'],
  'yue-nn': ['DATA-NANNING-DIALECT', 'DATA-OPENCC'],
  'csp-nn': ['DATA-NANNING-DIALECT', 'DATA-OPENCC'],
  'beida-18': ['DATA-BEIDASINITIC'],
  'wuu-nb': ['DATA-IONKAON-NINGBO', 'DATA-OPENCC'],
  'cdo-fz-1929': ['DATA-CIKLINBEKIN-1929', 'DATA-OPENCC'],
  'wuu-sh': ['DATA-WIKIPRON-SINITIC', 'DATA-OPENCC'],
  'nan-tc': ['DATA-WIKIPRON-SINITIC', 'DATA-OPENCC'],
  'cdo-fz': ['DATA-WIKIPRON-SINITIC', 'DATA-OPENCC'],
  'cpx-pt': ['DATA-WIKIPRON-SINITIC', 'DATA-OPENCC'],
  'hak-mx': ['DATA-WIKIPRON-SINITIC', 'DATA-OPENCC'],
  'hsn-cs': ['DATA-WIKIPRON-SINITIC', 'DATA-OPENCC'],
  'cjy-ty': ['DATA-WIKIPRON-SINITIC', 'DATA-OPENCC'],
  'mnp-jo': ['DATA-WIKIPRON-SINITIC', 'DATA-OPENCC'],
  'gan-nc': ['DATA-WIKIPRON-SINITIC', 'DATA-OPENCC'],
  'luh-lz': ['DATA-WIKIPRON-SINITIC', 'DATA-OPENCC'],
  'cmn-cd': ['DATA-SHUPIN-CD', 'DATA-OPENCC'],
  'beida-zihui': ['DATA-BEIDAZIHUI'],
  'liu-19': ['DATA-LIUSINITIC'],
};

function resolveBuiltinBaseCitations(params: {
  id: string;
  kind: string;
  historicalSchemeId?: HistoricalChineseSchemeId;
  siniticDialectId?: SiniticDialectId;
  mandarinStandard?: MappingStandard;
}): DictionaryCitationBundle | null {
  if (params.kind === 'mandarin' || params.id.startsWith('mandarin:')) {
    const std = params.mandarinStandard ?? params.id.slice('mandarin:'.length);
    if (std.startsWith('Standard Chinese')) {
      const items = collectRefItems(['REF-LEE-ZEE-2003', 'REF-READING-REPAIRS-2021', 'REF-PINYIN-1958']);
      return {
        summary: '北京官话普通话转写体系，依 Lee & Zee (2003) 标音规约与教育部国语辞典审校字音。',
        licenseBadge: '学术文献标引',
        originNote: '数据来自随包开放词表并经多字词/儿化规则统一整编。',
        items,
      };
    }
    const items = collectRefItems(['REF-UNTPHESOCA-2019', 'REF-READING-REPAIRS-2021', 'REF-PINYIN-1958']);
    return {
      summary: '普通话新老派中派基准记音体系（UntPhesoca），支持儿化自动/手动拆分与宽严式切换。',
      licenseBadge: 'CC0 / 文献标引',
      originNote: '对应 UntPhesoca 宽式/严式记音方案与《重编国语辞典修订本》校字记录。',
      items,
    };
  }

  if (params.kind === 'english' || params.id === 'english') {
    const items = collectRefItems(['DATA-CMUDICT']);
    return {
      summary: '基于 CMUdict 英语发音词典并经 ARPAbet → 严式 IPA 音节切分与重音映射转换。',
      licenseBadge: 'BSD-2-Clause',
      originNote: '离线英语标准词典（支持多读音切换与个人词条覆盖）。',
      items,
    };
  }

  if (params.kind === 'kana' || params.id === 'kana') {
    const items = collectRefItems(['DATA-JAPANESE-ACCENT', 'PROJ-PHONETICTOOLBOX-V3']);
    return {
      summary: '纯假名规则分拍转 IPA 引擎，继承 PhoneticToolbox 声韵与促音/长音/拨音严式规约。',
      licenseBadge: 'BSD-3-Clause / GPL-3.0+',
      originNote: '不使用 Text2Prosody 东京重音模型，严格按用户假名与音调记号合成。',
      items,
    };
  }

  if (params.kind === 'japanese' || params.id === 'japanese') {
    const items = collectRefItems(['DATA-JAPANESE-MFA', 'DATA-JAPANESE-ACCENT']);
    return {
      summary: '融合 Japanese MFA v3.0.0 假名分片与 Open JTalk NAIST-JDIC 汉字/东京音调核词典。',
      licenseBadge: 'CC BY 4.0 + BSD-3-Clause',
      originNote: '离线支持假名、日语汉字混合转写及东京重音降阶预测。',
      items,
    };
  }

  if (params.kind === 'korean' || params.id === BUILTIN_KOREAN_ID) {
    const items = collectRefItems(['DATA-KOREAN-MFA']);
    return {
      summary: '基于 Korean MFA v2.0.0a 并按韩国标准发音法与 Seoul Core 1.0.0 严式音标口径整编。',
      licenseBadge: 'CC BY 4.0',
      originNote: '保留词汇化紧音化、鼻音化与流音同化信号，适配 M33 神经声码流形。',
      items,
    };
  }

  if (params.kind === 'cantonese' || params.id === BUILTIN_FULL_CANTONESE_ID) {
    const items = collectRefItems(['DATA-CANTONESE-RIME', 'DATA-UNICODE-UNIHAN']);
    return {
      summary: '整合 CC BY 4.0 Rime Cantonese (jyut6ping3) 与 Unicode Unihan 简繁全字集粤拼。',
      licenseBadge: 'CC BY 4.0 + Unicode-3.0',
      originNote: '严格排除 ODbL 混合分表；按香港粤语严式 IPA 标定并补全入声 -p̚/-t̚/-k̚ 除阻。',
      items,
    };
  }

  if (params.kind === 'historical' || params.historicalSchemeId) {
    const schemeId = params.historicalSchemeId;
    const scheme = schemeId ? HISTORICAL_CHINESE_SCHEMES.find((s) => s.id === schemeId) : undefined;
    const refIds = schemeId ? HISTORICAL_CITATION_IDS[schemeId] : ['DATA-NK2028-TSHET-UINH', 'DATA-OPENCC'];
    const items = collectRefItems(refIds);
    const licenseBadge = schemeId === 'pboc' || schemeId === 'sagart2019-oc' || schemeId === 'schuessler-oc' || schemeId === 'schuessler-lhan'
      ? 'CC BY 4.0'
      : (schemeId === 'wangli-oc' || schemeId === 'lifangkuei-oc' || schemeId === 'zhengzhang-oc' ? 'CC0 + Apache-2.0 规则推导' : 'CC0-1.0 / MIT');
    return {
      summary: scheme?.description ?? '离线历史汉语（上古 / 东汉 / 中古切韵 / 近古官话）音系词典。',
      licenseBadge,
      originNote: '由内置历史音系分片提供（public/vocal-tract/assets/mc-qieyun-v1/）；多音字与简繁检索经 OpenCC 与广韵地位校核。',
      items,
    };
  }

  if (params.kind === 'sinitic' || params.siniticDialectId) {
    const did = params.siniticDialectId;
    const meta = did ? SINITIC_DIALECT_SCHEMES.find((s) => s.id === did) : undefined;
    const refIds = did ? SINITIC_CITATION_IDS[did] : ['DATA-WIKIPRON-SINITIC'];
    const items = collectRefItems(refIds);
    return {
      summary: meta?.description ?? '内置独立开源许可汉语方言词典分片。',
      licenseBadge: meta?.license ?? '开源独立分片',
      originNote: meta?.phonologyNote ?? '严格按对应开源方言分片与五度调值合成。',
      items,
    };
  }

  return null;
}

export function resolveDictionaryCitations(params: {
  id: string;
  kind: string;
  name: string;
  book?: UserLexiconBook;
  dialect?: SavedDialect;
  historicalSchemeId?: HistoricalChineseSchemeId;
  siniticDialectId?: SiniticDialectId;
  mandarinStandard?: MappingStandard;
}): DictionaryCitationBundle {
  // 1. Virtual MCPDict local hub
  if (params.id === 'mcpdict:hub' || params.kind === 'mcpdict') {
    const items = collectRefItems(['SRC-MCPDICT-BRIDGE', 'DATA-OPENCC']);
    return {
      summary: '汉字音典（osfans/MCPDict）本地只读挂载台：所有方言点、上古音与中古音分表均来自用户在本地指定的 APK/SQLite 数据库。',
      licenseBadge: '零内置 · BYOD 本地挂载',
      originNote: 'VoxFigura 仅运行本地音标清洗与只读检索桥接，不分发数据库内容；固定任意语言点时会自动留存原库「字表來源」与「參考文獻」。',
      items,
    };
  }

  // 2. Legacy built-in yue demo preset
  if (params.kind === 'preset' || params.id === 'yue') {
    const items = collectRefItems(['DATA-CANTONESE-RIME', 'PROJ-PHONETICTOOLBOX-V3']);
    return {
      summary: '内置广州粤语基础演示词表（仅含高频教学示例字），完整日常粤语转写请优先使用「粤语 · 完整粤拼词典」或汉字音典固定广州音。',
      licenseBadge: 'GPL-3.0+ / CC BY 4.0',
      originNote: '含粤语六调五度曲线与连读规则示例。',
      items,
    };
  }

  // 3. Built-in dictionaries (mandarin, english, kana, japanese, korean, cantonese, historical, sinitic)
  if (!params.book && !params.dialect) {
    const builtinBundle = resolveBuiltinBaseCitations(params);
    if (builtinBundle) return builtinBundle;
  }

  // 4. Personal books (`book` exists)
  if (params.book) {
    const book = params.book;
    const meta = book.sourceMeta;

    // 4a. Pinned or derived from local MCPDict
    if (meta?.provider === 'mcpdict' || book.baseDictionaryId === 'external:mcpdict') {
      const mcpSpecificItem: DictionaryCitationItem = {
        id: `MCPDICT-${meta?.langId || book.id}`,
        title: `${book.name}（汉字音典本地提取）`,
        authors: meta?.sourceBook || '详见《汉字音典》原字表来源',
        license: '外部词表版权归原编者与原出版物所有（仅限本地学习研究，禁止再分发）',
        citation: [
          meta?.sourceBook ? `字表来源：${meta.sourceBook}` : '',
          meta?.reference ? `参考文献：${meta.reference}` : '',
          meta?.region || meta?.partition ? `地点与分区：${[meta?.region, meta?.partition].filter(Boolean).join(' · ')}` : '',
        ]
          .filter(Boolean)
          .join('\n') || '由用户从本地汉字音典数据库提取。',
        note: book.externalNotice || '本地研究副本；原表未收字不回退普通话。',
        links: [{ label: '汉字音典项目主页', url: 'https://github.com/osfans/MCPDict' }],
      };
      const bridgeItems = collectRefItems(['SRC-MCPDICT-BRIDGE', 'DATA-OPENCC']);
      return {
        summary: `从本地《汉字音典》固定生成的「${book.name}」词典${meta?.isHistorical ? '（历史汉语拟音）' : '（方言读音）'}。`,
        licenseBadge: meta?.pinned === false ? '音典副本 · 个人保存' : '汉字音典 · 已固定',
        originNote: book.externalNotice || '来源与参考文献已从本地汉字音典数据库 info 表自动同步。',
        items: [mcpSpecificItem, ...bridgeItems],
      };
    }

    // 4b. Custom Old Chinese sound-rule generated dictionary
    if (book.baseDictionaryId === 'custom-oc-rules' || book.customOcRules) {
      const items = collectRefItems(['DATA-NK2028-TSHET-UINH', 'DATA-SHUOWENJIEZI', 'DATA-OPENCC']);
      return {
        summary: `依据用户自定声韵规则与 CC0《广韵》/ Apache-2.0《说文》谐声数据推导生成的上古音词典（${book.name}）。`,
        licenseBadge: 'CC0 + Apache-2.0 规则生成',
        originNote: '本地浏览器/桌面端洁净推导，未引用第三方受限拟音字表。',
        items,
      };
    }

    // 4c. External BYOD table imports (`external:ltc` / `external:sinitic`)
    if (book.baseDictionaryId === 'external:ltc' || book.baseDictionaryId === 'external:sinitic') {
      const isBaxter = /baxter|sagart|白一平|沙加尔/iu.test(`${book.name} ${book.externalNotice ?? ''}`);
      const isMcpTable = /mcpdict|汉字音典|漢字音典/iu.test(`${book.name} ${book.externalNotice ?? ''}`);
      const extraRefs = collectRefItems([
        ...(isBaxter ? ['REF-BAXTER-SAGART-2014'] : []),
        ...(isMcpTable ? ['SRC-MCPDICT-BRIDGE'] : []),
        'DATA-OPENCC',
      ]);
      const byodItem: DictionaryCitationItem = {
        id: `BYOD-${book.id}`,
        title: `${book.name}（用户本地 BYOD 导入词表）`,
        authors: '由用户外部自备文件导入（原数据版权归原整理者与文献作者所有）',
        license: 'BYOD 本地导入 · 仅供个人本地学习研究',
        citation: book.externalNotice || '用户通过本地表格/Rime/CLDF/XLSX 导入生成的个人研究词典。',
        note: '导入过程中自动保留上游文件头声明与参考文献信息，不经服务器存储或传播。',
        links: isBaxter
          ? [{ label: '白一平–沙加尔发布页', url: 'https://ocbaxtersagart.lsait.lsa.umich.edu/' }]
          : [],
      };
      return {
        summary: `用户自行导入的外部${book.baseDictionaryId === 'external:ltc' ? '历史汉语' : '方言'}研究词表。`,
        licenseBadge: 'BYOD 本地导入',
        originNote: book.externalNotice || '外部受版权或协议约束的词表仅保存在本机 IndexedDB/存储中，切勿再分发。',
        items: [byodItem, ...extraRefs],
      };
    }

    // 4d. Personal book forked/inherited from a built-in dictionary
    if (book.baseDictionaryId) {
      const inherited = resolveBuiltinBaseCitations({
        id: book.baseDictionaryId,
        kind: params.historicalSchemeId
          ? 'historical'
          : (params.siniticDialectId ? 'sinitic' : (book.baseDictionaryId.startsWith('mandarin:') ? 'mandarin' : book.baseDictionaryId)),
        historicalSchemeId: params.historicalSchemeId,
        siniticDialectId: params.siniticDialectId,
        mandarinStandard: params.mandarinStandard,
      });
      if (inherited) {
        return {
          ...inherited,
          licenseBadge: `基于内置 · ${inherited.licenseBadge}`,
          originNote: `当前个人词典「${book.name}」继承自内置词典「${book.baseDictionaryId}」，局部修改仅保存在本机。`,
        };
      }
    }

    // 4e. Pure local user-authored personal book
    return {
      summary: `用户本地自建个人发音词典「${book.name}」，所有字词、国际音标与韵律包络均由用户在本机创建与维护。`,
      licenseBadge: '本地自建词典',
      originNote: hasDefaultDictionaryAliases(book.id)
        ? '已配置自定义调用标签；可随时导出为 JSON 在个人设备间迁移备份。'
        : '所有词条仅存放在本机浏览器存储 / IndexedDB 中，不会随软件分发或上传至远端服务器。',
      items: [
        {
          id: `USER-BOOK-${book.id}`,
          title: book.name,
          authors: '本机用户自建与校订',
          license: '用户私有本地数据',
          citation: `用户于 VoxFigura 本地工作台创建并维护的个人发音词典（ID: ${book.id}）。`,
          note: book.externalNotice || '若词典中曾贴入外部文献读音，请自行留存对应文献出处并遵守原数据协议。',
          links: [],
        },
      ],
    };
  }

  // 5. User-created Dialect Pack
  if (params.dialect) {
    return {
      summary: `用户自定义方言规则词典「${params.dialect.name}」（含调类调值轮廓、连读变调规则与本地字词表）。`,
      licenseBadge: '本地自建方言',
      originNote: '数据仅保存于本机，可通过 JSON 导出备份或与其他研究者私下交换自编规则。',
      items: [
        {
          id: `USER-DIALECT-${params.dialect.id}`,
          title: params.dialect.name,
          authors: '本机用户自建与编辑',
          license: '用户私有本地数据',
          citation: `VoxFigura 方言工具箱规则词典（基础参照：${params.dialect.base || '自定义'}；ID: ${params.dialect.id}）。`,
          note: '若词表中包含调查语料或文献例字，建议在词条备注或名称中注明发音人与文献来源。',
          links: [],
        },
      ],
    };
  }

  return {
    summary: `当前词典「${params.name}」`,
    licenseBadge: '本地词典',
    originNote: '详见「关于 / 致谢与文献引用」页面。',
    items: [],
  };
}
