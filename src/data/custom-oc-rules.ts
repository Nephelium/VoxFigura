import {
  loadHistoricalChineseDictionary,
  loadHistoricalCorePositions,
  type HistoricalCharEntry,
  type HistoricalChineseLexicon,
  type HistoricalPositionMeta,
  type HistoricalSchemeReading,
} from '@vocalcut/g2p';
import { isDictionaryIpa } from './pronunciation-dictionaries';

export const CUSTOM_OC_RULE_SCHEMA = 'voxfigura/custom-oc-rules/1' as const;
export const CUSTOM_OC_CLEAN_ROOM_BASE = 'CC0-Guangyun+Apache2-Shuowen' as const;
export const CUSTOM_OC_RULE_DISCLAIMER = '按音韵地位与古韵部规则动态推导，非学术专著逐字考订表' as const;

export const TRAD_30_GROUPS = [
  '之', '職', '蒸',
  '幽', '覺', '冬',
  '宵', '藥',
  '侯', '屋', '東',
  '魚', '鐸', '陽',
  '支', '錫', '耕',
  '脂', '質', '真',
  '微', '物', '文',
  '歌', '月', '元',
  '侵', '緝',
  '談', '葉',
] as const;

export type Trad30GroupId = (typeof TRAD_30_GROUPS)[number];

export const CANONICAL_GUANGYUN_INITIALS = [
  '幫', '滂', '並', '明',
  '非', '敷', '奉', '微',
  '端', '透', '定', '泥', '來',
  '知', '徹', '澄', '孃',
  '精', '清', '從', '心', '邪',
  '莊', '初', '崇', '生', '俟',
  '章', '昌', '船', '書', '常', '日', '以',
  '見', '溪', '羣', '疑', '曉', '匣', '云', '影',
] as const;

export type CustomOcTemplateId = 'wangli-1985' | 'lifangkuei-1971' | 'six-vowel-teaching';
export type CustomOcToneMode = 'none' | 'segmental' | 'chao';

export interface CustomOcRuleProfile {
  schema: typeof CUSTOM_OC_RULE_SCHEMA;
  cleanRoomBase: typeof CUSTOM_OC_CLEAN_ROOM_BASE;
  disclaimer: string;
  templateId: CustomOcTemplateId;
  initials: Record<string, string>;
  rhymeGroups: Record<Trad30GroupId, string>;
  medials: {
    div2: string;
    div3: string;
    hekouVelar: string;
    hekouOther: string;
    applyHekouVelar: boolean;
    applyHekouOther: boolean;
  };
  voicelessSonorants: {
    enabled: boolean;
    m: string;
    n: string;
    ng: string;
    l: string;
  };
  tones: {
    mode: CustomOcToneMode;
    ping: string;
    shang: string;
    qu: string;
    ruUnreleased: boolean;
  };
}

export interface CustomOcTemplateMeta {
  id: CustomOcTemplateId;
  label: string;
  summary: string;
}

export const CUSTOM_OC_TEMPLATES: readonly CustomOcTemplateMeta[] = [
  {
    id: 'wangli-1985',
    label: '王力体系规则模板（1985 · 非原著逐字表）',
    summary: '30 韵部 × 33 声母，平 ˧ / 上 ˧˥ / 去 ˥˩ / 入 ˧，以母 ʎ',
  },
  {
    id: 'lifangkuei-1971',
    label: '李方桂体系规则模板（1971 · 非原著逐字表）',
    summary: '四元音复元音与圆唇舌根音 kʷ/ɡʷ、清鼻流音 m̥/n̥/ŋ̥/l̥、合口介音 u，上聲 -ʔ / 去聲 -h',
  },
  {
    id: 'six-vowel-teaching',
    label: '通用六元音教学模板（规则起点 · 非专著原表）',
    summary: '简洁六元音教学框架（a/e/o/i/u/ə），二等 r 介音，上声 -ʔ / 去声 -s，适于自行调参对比',
  },
];

const INITIAL_ALIAS_CANONICAL: Readonly<Record<string, string>> = {
  '群': '羣',
  '娘': '孃',
  '禪': '常',
};

const VELAR_LARYNGEAL_INITIALS = new Set(['見', '溪', '羣', '疑', '曉', '匣', '云', '影']);
const LABIAL_INITIALS = new Set(['幫', '滂', '並', '明', '非', '敷', '奉', '微']);

const WANGLI_INITIALS: Record<string, string> = {
  '幫': 'p', '滂': 'pʰ', '並': 'b', '明': 'm',
  '非': 'p', '敷': 'pʰ', '奉': 'b', '微': 'm',
  '端': 't', '透': 'tʰ', '定': 'd', '泥': 'n', '來': 'l',
  '知': 't', '徹': 'tʰ', '澄': 'd', '孃': 'n',
  '精': 'ts', '清': 'tsʰ', '從': 'dz', '心': 's', '邪': 'z',
  '莊': 'tʃ', '初': 'tʃʰ', '崇': 'dʒ', '生': 'ʃ', '俟': 'ʒ',
  '章': 'tɕ', '昌': 'tɕʰ', '船': 'dʑ', '書': 'ɕ', '常': 'ʑ', '日': 'ȵ', '以': 'ʎ',
  '見': 'k', '溪': 'kʰ', '羣': 'ɡ', '疑': 'ŋ', '曉': 'x', '匣': 'ɣ', '云': 'ɣ', '影': 'ʔ',
};

const WANGLI_RHYMES: Record<Trad30GroupId, string> = {
  '之': 'ə', '職': 'ək', '蒸': 'əŋ',
  '幽': 'u', '覺': 'uk', '冬': 'uŋ',
  '宵': 'au', '藥': 'auk',
  '侯': 'o', '屋': 'ok', '東': 'oŋ',
  '魚': 'a', '鐸': 'ak', '陽': 'aŋ',
  '支': 'e', '錫': 'ek', '耕': 'eŋ',
  '脂': 'ei', '質': 'et', '真': 'en',
  '微': 'əi', '物': 'ət', '文': 'ən',
  '歌': 'ai', '月': 'at', '元': 'an',
  '侵': 'əm', '緝': 'əp',
  '談': 'am', '葉': 'ap',
};

const LFK_INITIALS: Record<string, string> = {
  '幫': 'p', '滂': 'pʰ', '並': 'b', '明': 'm',
  '非': 'p', '敷': 'pʰ', '奉': 'b', '微': 'm',
  '端': 't', '透': 'tʰ', '定': 'd', '泥': 'n', '來': 'l',
  '知': 'tr', '徹': 'tʰr', '澄': 'dr', '孃': 'nr',
  '精': 'ts', '清': 'tsʰ', '從': 'dz', '心': 's', '邪': 'z',
  '莊': 'tsr', '初': 'tsʰr', '崇': 'dzr', '生': 'sr', '俟': 'zr',
  '章': 'tj', '昌': 'tʰj', '船': 'dj', '書': 'stj', '常': 'dj', '日': 'nj', '以': 'r',
  '見': 'k', '溪': 'kʰ', '羣': 'ɡ', '疑': 'ŋ', '曉': 'x', '匣': 'ɡ', '云': 'ɡ', '影': 'ʔ',
};

const LFK_RHYMES: Record<Trad30GroupId, string> = {
  '之': 'əɡ', '職': 'ək', '蒸': 'əŋ',
  '幽': 'əɡʷ', '覺': 'əkʷ', '冬': 'əŋʷ',
  '宵': 'aɡʷ', '藥': 'akʷ',
  '侯': 'uɡ', '屋': 'uk', '東': 'uŋ',
  '魚': 'aɡ', '鐸': 'ak', '陽': 'aŋ',
  '支': 'iɡ', '錫': 'ik', '耕': 'iŋ',
  '脂': 'id', '質': 'it', '真': 'in',
  '微': 'əd', '物': 'ət', '文': 'ən',
  '歌': 'ar', '月': 'at', '元': 'an',
  '侵': 'əm', '緝': 'əp',
  '談': 'am', '葉': 'ap',
};

const SIX_VOWEL_INITIALS: Record<string, string> = {
  '幫': 'p', '滂': 'pʰ', '並': 'b', '明': 'm',
  '非': 'p', '敷': 'pʰ', '奉': 'b', '微': 'm',
  '端': 't', '透': 'tʰ', '定': 'd', '泥': 'n', '來': 'l',
  '知': 't', '徹': 'tʰ', '澄': 'd', '孃': 'n',
  '精': 'ts', '清': 'tsʰ', '從': 'dz', '心': 's', '邪': 'z',
  '莊': 'ts', '初': 'tsʰ', '崇': 'dz', '生': 's', '俟': 'z',
  '章': 't', '昌': 'tʰ', '船': 'd', '書': 's', '常': 'd', '日': 'n', '以': 'l',
  '見': 'k', '溪': 'kʰ', '羣': 'ɡ', '疑': 'ŋ', '曉': 'qʰ', '匣': 'ɡ', '云': 'ɡ', '影': 'ʔ',
};

const SIX_VOWEL_RHYMES: Record<Trad30GroupId, string> = {
  '之': 'ə', '職': 'ək', '蒸': 'əŋ',
  '幽': 'u', '覺': 'uk', '冬': 'uŋ',
  '宵': 'ew', '藥': 'ewk',
  '侯': 'o', '屋': 'ok', '東': 'oŋ',
  '魚': 'a', '鐸': 'ak', '陽': 'aŋ',
  '支': 'e', '錫': 'ek', '耕': 'eŋ',
  '脂': 'ij', '質': 'it', '真': 'in',
  '微': 'əj', '物': 'ət', '文': 'ən',
  '歌': 'aj', '月': 'at', '元': 'an',
  '侵': 'əm', '緝': 'əp',
  '談': 'am', '葉': 'ap',
};

export function createCustomOcTemplate(templateId: CustomOcTemplateId = 'wangli-1985'): CustomOcRuleProfile {
  if (templateId === 'lifangkuei-1971') {
    return {
      schema: CUSTOM_OC_RULE_SCHEMA,
      cleanRoomBase: CUSTOM_OC_CLEAN_ROOM_BASE,
      disclaimer: CUSTOM_OC_RULE_DISCLAIMER,
      templateId,
      initials: { ...LFK_INITIALS },
      rhymeGroups: { ...LFK_RHYMES },
      medials: {
        div2: 'r',
        div3: 'j',
        hekouVelar: 'ʷ',
        hekouOther: 'u',
        applyHekouVelar: true,
        applyHekouOther: true,
      },
      voicelessSonorants: {
        enabled: true,
        m: 'm̥',
        n: 'n̥',
        ng: 'ŋ̥',
        l: 'l̥',
      },
      tones: {
        mode: 'segmental',
        ping: '',
        shang: 'ʔ',
        qu: 'h',
        ruUnreleased: true,
      },
    };
  }
  if (templateId === 'six-vowel-teaching') {
    return {
      schema: CUSTOM_OC_RULE_SCHEMA,
      cleanRoomBase: CUSTOM_OC_CLEAN_ROOM_BASE,
      disclaimer: CUSTOM_OC_RULE_DISCLAIMER,
      templateId,
      initials: { ...SIX_VOWEL_INITIALS },
      rhymeGroups: { ...SIX_VOWEL_RHYMES },
      medials: {
        div2: 'r',
        div3: '',
        hekouVelar: 'ʷ',
        hekouOther: 'w',
        applyHekouVelar: true,
        applyHekouOther: true,
      },
      voicelessSonorants: {
        enabled: true,
        m: 'm̥',
        n: 'n̥',
        ng: 'ŋ̥',
        l: 'l̥',
      },
      tones: {
        mode: 'segmental',
        ping: '',
        shang: 'ʔ',
        qu: 's',
        ruUnreleased: true,
      },
    };
  }
  return {
    schema: CUSTOM_OC_RULE_SCHEMA,
    cleanRoomBase: CUSTOM_OC_CLEAN_ROOM_BASE,
    disclaimer: CUSTOM_OC_RULE_DISCLAIMER,
    templateId: 'wangli-1985',
    initials: { ...WANGLI_INITIALS },
    rhymeGroups: { ...WANGLI_RHYMES },
    medials: {
      div2: 'e',
      div3: 'i',
      hekouVelar: 'w',
      hekouOther: 'w',
      applyHekouVelar: true,
      applyHekouOther: true,
    },
    voicelessSonorants: {
      enabled: false,
      m: 'm̥',
      n: 'n̥',
      ng: 'ŋ̥',
      l: 'l̥',
    },
    tones: {
      mode: 'chao',
      ping: '˧',
      shang: '˧˥',
      qu: '˥˩',
      ruUnreleased: true,
    },
  };
}

export function cloneCustomOcRules(rules: CustomOcRuleProfile): CustomOcRuleProfile {
  return {
    ...rules,
    initials: { ...rules.initials },
    rhymeGroups: { ...rules.rhymeGroups },
    medials: { ...rules.medials },
    voicelessSonorants: { ...rules.voicelessSonorants },
    tones: { ...rules.tones },
  };
}

export function sanitizeCustomOcRuleProfile(raw: unknown): CustomOcRuleProfile | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const obj = raw as Record<string, unknown>;
  const tpl: CustomOcTemplateId =
    obj.templateId === 'lifangkuei-1971' || obj.templateId === 'six-vowel-teaching'
      ? obj.templateId
      : 'wangli-1985';
  const base = createCustomOcTemplate(tpl);

  const initialsRaw = obj.initials;
  if (initialsRaw && typeof initialsRaw === 'object' && !Array.isArray(initialsRaw)) {
    for (const init of CANONICAL_GUANGYUN_INITIALS) {
      const val = (initialsRaw as Record<string, unknown>)[init];
      if (typeof val === 'string') {
        const trimmed = val.trim();
        if (trimmed.length === 0 || trimmed.length > 12) return null;
        base.initials[init] = trimmed;
      }
    }
  }
  const rhymesRaw = obj.rhymeGroups;
  if (rhymesRaw && typeof rhymesRaw === 'object' && !Array.isArray(rhymesRaw)) {
    for (const grp of TRAD_30_GROUPS) {
      const val = (rhymesRaw as Record<string, unknown>)[grp];
      if (typeof val === 'string') {
        const trimmed = val.trim();
        if (trimmed.length === 0 || trimmed.length > 16) return null;
        base.rhymeGroups[grp] = trimmed;
      }
    }
  }
  if (obj.medials && typeof obj.medials === 'object' && !Array.isArray(obj.medials)) {
    const m = obj.medials as Record<string, unknown>;
    if (typeof m.div2 === 'string' && m.div2.trim().length <= 6) base.medials.div2 = m.div2.trim();
    if (typeof m.div3 === 'string' && m.div3.trim().length <= 6) base.medials.div3 = m.div3.trim();
    if (typeof m.hekouVelar === 'string' && m.hekouVelar.trim().length <= 6) base.medials.hekouVelar = m.hekouVelar.trim();
    if (typeof m.hekouOther === 'string' && m.hekouOther.trim().length <= 6) base.medials.hekouOther = m.hekouOther.trim();
    if (typeof m.applyHekouVelar === 'boolean') base.medials.applyHekouVelar = m.applyHekouVelar;
    if (typeof m.applyHekouOther === 'boolean') base.medials.applyHekouOther = m.applyHekouOther;
  }
  if (obj.voicelessSonorants && typeof obj.voicelessSonorants === 'object' && !Array.isArray(obj.voicelessSonorants)) {
    const v = obj.voicelessSonorants as Record<string, unknown>;
    if (typeof v.enabled === 'boolean') base.voicelessSonorants.enabled = v.enabled;
    if (typeof v.m === 'string' && v.m.trim().length <= 8) base.voicelessSonorants.m = v.m.trim();
    if (typeof v.n === 'string' && v.n.trim().length <= 8) base.voicelessSonorants.n = v.n.trim();
    if (typeof v.ng === 'string' && v.ng.trim().length <= 8) base.voicelessSonorants.ng = v.ng.trim();
    if (typeof v.l === 'string' && v.l.trim().length <= 8) base.voicelessSonorants.l = v.l.trim();
  }
  if (obj.tones && typeof obj.tones === 'object' && !Array.isArray(obj.tones)) {
    const t = obj.tones as Record<string, unknown>;
    if (t.mode === 'none' || t.mode === 'segmental' || t.mode === 'chao') base.tones.mode = t.mode;
    if (typeof t.ping === 'string' && t.ping.trim().length <= 8) base.tones.ping = t.ping.trim();
    if (typeof t.shang === 'string' && t.shang.trim().length <= 8) base.tones.shang = t.shang.trim();
    if (typeof t.qu === 'string' && t.qu.trim().length <= 8) base.tones.qu = t.qu.trim();
    if (typeof t.ruUnreleased === 'boolean') base.tones.ruUnreleased = t.ruUnreleased;
  }
  return base;
}

export function customOcRulesHash(rules: CustomOcRuleProfile): string {
  return JSON.stringify([
    rules.templateId,
    CANONICAL_GUANGYUN_INITIALS.map((k) => rules.initials[k] ?? ''),
    TRAD_30_GROUPS.map((g) => rules.rhymeGroups[g] ?? ''),
    rules.medials,
    rules.voicelessSonorants,
    rules.tones,
  ]);
}

interface ParsedRuleSeedRow {
  ch: string;
  tradOrigin: string;
  group30: Trad30GroupId;
  initial: string;
  div: string;
  fin: string;
  tone: string;
  isHekou: boolean;
  xiaoSonorant: 'm' | 'n' | 'ng' | 'l' | null;
}

let cachedSeedsPromise: Promise<readonly ParsedRuleSeedRow[]> | null = null;
const POS_PARSE_RE = /^(幫|滂|並|明|非|敷|奉|微|端|透|定|泥|來|知|徹|澄|孃|娘|精|清|從|心|邪|莊|初|崇|生|俟|章|昌|船|書|常|禪|日|見|溪|羣|群|疑|曉|匣|云|以|影)([開合])?([一二三四])([AB])?([^平上去入]+)([平上去入])$/u;

function detectXiaoSonorantKind(ipa: string): 'm' | 'n' | 'ng' | 'l' | null {
  if (ipa.startsWith('m̥')) return 'm';
  if (ipa.startsWith('n̥')) return 'n';
  if (ipa.startsWith('ŋ̥')) return 'ng';
  if (ipa.startsWith('l̥')) return 'l';
  return null;
}

async function loadRuleSeedRows(baseUrl?: string): Promise<readonly ParsedRuleSeedRow[]> {
  if (!baseUrl && cachedSeedsPromise) return cachedSeedsPromise;
  const loader = (async () => {
    const [wangliLex, lfkLex, core] = await Promise.all([
      loadHistoricalChineseDictionary('wangli-oc', baseUrl),
      loadHistoricalChineseDictionary('lifangkuei-oc', baseUrl),
      loadHistoricalCorePositions(baseUrl),
    ]);

    const xiaoByChar = new Map<string, 'm' | 'n' | 'ng' | 'l'>();
    for (const [ch, entry] of lfkLex.chars.entries()) {
      for (const pid of entry.posIds) {
        const ipa = lfkLex.readings.get(pid)?.ipa ?? '';
        const kind = detectXiaoSonorantKind(ipa);
        if (kind) {
          xiaoByChar.set(ch, kind);
          break;
        }
      }
    }

    const posMetaCache = new Map<string, HistoricalPositionMeta>();
    for (const [pid, meta] of core.positions.entries()) {
      posMetaCache.set(pid, meta);
    }

    const seeds: ParsedRuleSeedRow[] = [];
    for (const [ch, charEntry] of wangliLex.chars.entries()) {
      const coreEntry = core.chars.get(ch) ?? core.chars.get(charEntry.tradOrigin);
      const pids = coreEntry?.posIds ?? [];
      const corePositions = pids
        .map((id) => posMetaCache.get(id))
        .filter((p): p is HistoricalPositionMeta => Boolean(p));

      for (const pid of charEntry.posIds) {
        const reading = wangliLex.readings.get(pid);
        const pos = wangliLex.positions.get(pid);
        if (!reading || !pos) continue;
        const gm = /（([^（）·]+)部/u.exec(pos.desc);
        const pm = /（切韻：([^）]+)）/u.exec(reading.extraNote);
        if (!gm || !pm) continue;
        const group30 = gm[1] as Trad30GroupId;
        if (!TRAD_30_GROUPS.includes(group30)) continue;
        const parsed = POS_PARSE_RE.exec(pm[1]);
        if (!parsed) continue;
        const rawInitial = parsed[1];
        const initial = INITIAL_ALIAS_CANONICAL[rawInitial] ?? rawInitial;
        const div = parsed[3];
        const fin = parsed[5];
        const tone = parsed[6];

        const exactPos = corePositions.find(
          (p) => (INITIAL_ALIAS_CANONICAL[p.initial] ?? p.initial) === initial && p.division === div && p.final === fin && p.tone === tone,
        );
        const isHekou = exactPos
          ? exactPos.kaihe === '合'
          : (reading.ipa.includes('w') || reading.ipa.includes('ʷ'));

        seeds.push({
          ch,
          tradOrigin: charEntry.tradOrigin || ch,
          group30,
          initial,
          div,
          fin,
          tone,
          isHekou,
          xiaoSonorant: initial === '曉' ? (xiaoByChar.get(ch) ?? null) : null,
        });
      }
    }
    return seeds;
  })();

  if (!baseUrl) {
    const wrapped = loader.catch((err) => {
      if (cachedSeedsPromise === wrapped) {
        cachedSeedsPromise = null;
      }
      throw err;
    });
    cachedSeedsPromise = wrapped;
    return wrapped;
  }
  return loader;
}

export function deriveReadingFromCustomRules(
  seed: Pick<ParsedRuleSeedRow, 'group30' | 'initial' | 'div' | 'tone' | 'isHekou' | 'xiaoSonorant'>,
  rules: CustomOcRuleProfile,
): string | null {
  const canonicalInit = INITIAL_ALIAS_CANONICAL[seed.initial] ?? seed.initial;
  let init = '';
  if (rules.voicelessSonorants.enabled && canonicalInit === '曉' && seed.xiaoSonorant) {
    init = rules.voicelessSonorants[seed.xiaoSonorant] ?? '';
  } else {
    init = rules.initials[canonicalInit] ?? '';
  }
  if (!init) return null;

  let medial = '';
  const div2 = rules.medials.div2;
  const div3 = rules.medials.div3;
  if (seed.div === '二' && div2 && !init.endsWith(div2)) {
    medial += div2;
  } else if (seed.div === '三' && div3 && !init.endsWith(div3)) {
    medial += div3;
  }

  let core = (rules.rhymeGroups[seed.group30] ?? '').trim();
  if (!core) return null;

  const isVelarLaryngeal = VELAR_LARYNGEAL_INITIALS.has(canonicalInit) || init.includes('ŋ̥');
  const isLabial = LABIAL_INITIALS.has(canonicalInit);

  if (seed.isHekou) {
    if (isVelarLaryngeal && rules.medials.applyHekouVelar) {
      const hv = rules.medials.hekouVelar;
      if (hv === 'ʷ') {
        if (!init.includes('ʷ')) init = `${init}ʷ`;
      } else if (hv && !init.includes(hv) && !medial.includes(hv)) {
        medial = medial === div3 && rules.templateId === 'wangli-1985'
          ? `${medial}${hv}`
          : `${hv}${medial}`;
      }
    } else if (!isLabial && rules.medials.applyHekouOther) {
      const ho = rules.medials.hekouOther;
      const skipRoundedBack =
        ho === 'u' &&
        (core.startsWith('u') || ['幽', '覺', '冬', '宵', '藥', '侯', '屋', '東'].includes(seed.group30));
      if (ho && !skipRoundedBack && !init.includes(ho) && !medial.includes(ho)) {
        medial = `${medial}${ho}`;
      }
    }
  }

  if (rules.tones.ruUnreleased && seed.tone === '入') {
    core = core.replace(/([ptk])̚?$/u, '$1̚');
  }

  let toneSuffix = '';
  if (rules.tones.mode === 'segmental') {
    if (seed.tone === '平') toneSuffix = rules.tones.ping;
    else if (seed.tone === '上') toneSuffix = rules.tones.shang;
    else if (seed.tone === '去') toneSuffix = rules.tones.qu;
  } else if (rules.tones.mode === 'chao') {
    if (seed.tone === '平') toneSuffix = rules.tones.ping;
    else if (seed.tone === '上') toneSuffix = rules.tones.shang;
    else if (seed.tone === '去') toneSuffix = rules.tones.qu;
    else if (seed.tone === '入') toneSuffix = rules.tones.ping;
  }

  const ipa = (init + medial + core + toneSuffix).replaceAll('g', 'ɡ').normalize('NFC');
  return isDictionaryIpa(ipa) ? ipa : null;
}

const PREVIEW_SAMPLE_SEEDS: ReadonlyArray<
  { ch: string } & Pick<ParsedRuleSeedRow, 'group30' | 'initial' | 'div' | 'tone' | 'isHekou' | 'xiaoSonorant'>
> = [
  { ch: '关', group30: '元', initial: '見', div: '二', tone: '平', isHekou: true, xiaoSonorant: null },
  { ch: '雎', group30: '魚', initial: '清', div: '三', tone: '平', isHekou: false, xiaoSonorant: null },
  { ch: '月', group30: '月', initial: '疑', div: '三', tone: '入', isHekou: true, xiaoSonorant: null },
  { ch: '雪', group30: '月', initial: '心', div: '三', tone: '入', isHekou: true, xiaoSonorant: null },
  { ch: '天', group30: '真', initial: '透', div: '四', tone: '平', isHekou: false, xiaoSonorant: null },
  { ch: '人', group30: '真', initial: '日', div: '三', tone: '平', isHekou: false, xiaoSonorant: null },
  { ch: '山', group30: '元', initial: '生', div: '二', tone: '平', isHekou: false, xiaoSonorant: null },
  { ch: '水', group30: '微', initial: '書', div: '三', tone: '上', isHekou: true, xiaoSonorant: null },
  { ch: '火', group30: '微', initial: '曉', div: '一', tone: '上', isHekou: true, xiaoSonorant: 'm' },
  { ch: '上', group30: '陽', initial: '常', div: '三', tone: '上', isHekou: false, xiaoSonorant: null },
  { ch: '以', group30: '之', initial: '以', div: '三', tone: '上', isHekou: false, xiaoSonorant: null },
  { ch: '来', group30: '之', initial: '來', div: '一', tone: '平', isHekou: false, xiaoSonorant: null },
  { ch: '端', group30: '元', initial: '端', div: '一', tone: '平', isHekou: true, xiaoSonorant: null },
  { ch: '丹', group30: '元', initial: '端', div: '一', tone: '平', isHekou: false, xiaoSonorant: null },
  { ch: '亂', group30: '元', initial: '來', div: '一', tone: '去', isHekou: true, xiaoSonorant: null },
  { ch: '爛', group30: '元', initial: '來', div: '一', tone: '去', isHekou: false, xiaoSonorant: null },
];

export interface CustomOcPreviewItem {
  ch: string;
  ipa: string;
  group30: Trad30GroupId;
}

export function previewCustomOcRules(rules: CustomOcRuleProfile): CustomOcPreviewItem[] {
  return PREVIEW_SAMPLE_SEEDS.map((sample) => ({
    ch: sample.ch,
    group30: sample.group30,
    ipa: deriveReadingFromCustomRules(sample, rules) ?? '?',
  }));
}

const MAX_COMPILED_RULE_LEXICON_CACHE = 8;
const compiledRuleLexiconCache = new Map<string, HistoricalChineseLexicon>();
const compiledRuleLexiconInFlight = new Map<string, Promise<HistoricalChineseLexicon>>();
const compiledLexiconByBookId = new Map<string, { hash: string; lexicon: HistoricalChineseLexicon }>();

function setCompiledRuleLexiconCache(hash: string, lexicon: HistoricalChineseLexicon): void {
  if (compiledRuleLexiconCache.has(hash)) {
    compiledRuleLexiconCache.delete(hash);
  }
  compiledRuleLexiconCache.set(hash, lexicon);
  while (compiledRuleLexiconCache.size > MAX_COMPILED_RULE_LEXICON_CACHE) {
    const oldestKey = compiledRuleLexiconCache.keys().next().value;
    if (oldestKey === undefined) break;
    compiledRuleLexiconCache.delete(oldestKey);
  }
}

export async function compileCustomOcRuleLexicon(
  rules: CustomOcRuleProfile,
  baseUrl?: string,
): Promise<HistoricalChineseLexicon> {
  const hash = `${baseUrl ?? '__default__'}:${customOcRulesHash(rules)}`;
  const cached = compiledRuleLexiconCache.get(hash);
  if (cached) {
    // Refresh LRU recency
    compiledRuleLexiconCache.delete(hash);
    compiledRuleLexiconCache.set(hash, cached);
    return cached;
  }
  const inflight = compiledRuleLexiconInFlight.get(hash);
  if (inflight) return inflight;

  const task = (async () => {
    const seeds = await loadRuleSeedRows(baseUrl);
    const positions = new Map<string, HistoricalPositionMeta>();
    const readings = new Map<string, HistoricalSchemeReading>();
    const charBuckets = new Map<string, { tradOrigin: string; posIds: string[]; seenIpas: Set<string> }>();
    let seq = 0;

    for (const seed of seeds) {
      const ipa = deriveReadingFromCustomRules(seed, rules);
      if (!ipa) continue;
      let bucket = charBuckets.get(seed.ch);
      if (!bucket) {
        bucket = { tradOrigin: seed.tradOrigin, posIds: [], seenIpas: new Set() };
        charBuckets.set(seed.ch, bucket);
      }
      if (bucket.seenIpas.has(ipa)) continue;
      bucket.seenIpas.add(ipa);
      seq++;
      const posId = `cr_${seq}`;
      const hekouLabel = seed.isHekou ? '合' : '開';
      positions.set(posId, {
        posId,
        desc: `自定上古規則（${seed.group30}部 · ${seed.initial}${hekouLabel}${seed.div}${seed.tone}）`,
        fanqie: '',
        initial: seed.initial,
        final: seed.fin,
        division: seed.div,
        kaihe: hekouLabel,
        chongniu: '',
        tone: seed.tone,
        qingzhuo: '',
      });
      readings.set(posId, {
        ipa,
        extraNote: `${rules.disclaimer}（${seed.group30}部 · ${seed.initial}${hekouLabel}${seed.div}${seed.tone}）`,
      });
      bucket.posIds.push(posId);
    }

    const chars = new Map<string, HistoricalCharEntry>();
    for (const [ch, bucket] of charBuckets.entries()) {
      chars.set(ch, { char: ch, tradOrigin: bucket.tradOrigin, posIds: bucket.posIds });
    }
    const lexicon: HistoricalChineseLexicon = {
      schemeId: 'wangli-oc',
      positions,
      chars,
      words: new Map(),
      readings,
      maxWordLen: 1,
    };
    setCompiledRuleLexiconCache(hash, lexicon);
    return lexicon;
  })().finally(() => {
    compiledRuleLexiconInFlight.delete(hash);
  });

  compiledRuleLexiconInFlight.set(hash, task);
  return task;
}

export function getCachedCustomOcRuleLexicon(
  bookId: string,
  rules: CustomOcRuleProfile,
): HistoricalChineseLexicon | undefined {
  const hash = customOcRulesHash(rules);
  const direct = compiledLexiconByBookId.get(bookId);
  if (direct && direct.hash === hash) return direct.lexicon;
  const globalHit = compiledRuleLexiconCache.get(`__default__:${hash}`);
  if (globalHit) {
    compiledLexiconByBookId.set(bookId, { hash, lexicon: globalHit });
    return globalHit;
  }
  return undefined;
}

export async function ensureCustomOcRuleLexicon(
  bookId: string,
  rules: CustomOcRuleProfile,
  baseUrl?: string,
): Promise<HistoricalChineseLexicon | undefined> {
  const hash = customOcRulesHash(rules);
  try {
    const lexicon = await compileCustomOcRuleLexicon(rules, baseUrl);
    compiledLexiconByBookId.set(bookId, { hash, lexicon });
    return lexicon;
  } catch (err) {
    console.warn('[VoxFigura] 自定义上古规则词典展开失败:', err);
    return undefined;
  }
}
