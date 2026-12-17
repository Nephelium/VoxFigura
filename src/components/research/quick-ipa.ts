import { msToSamples, type Clip, type PhonationAnchor, type Syllable } from '@vocalcut/core';
import { matchingIpaReferences, type IpaReference } from '@/data/ipa-reference-library';
import { affricateEquivalenceVariants, canonicalizeAffricateIpa, normalizedPhone, phoneTraits } from '@/data/ipa-segments';
import { buildSegmentsForSyllable, replaceSegmentIpa, type QuickIpaItem } from './research-utils';
import { currentLocale, t, type AppLocale } from '@/i18n';

export interface IpaChartOverlayEntry {
  title?: string;
  subtitle?: string;
  columnGroups?: string[];
  columns?: string[];
  rows?: string[];
  groups?: Array<{ label?: string; hint?: string }>;
}

export interface IpaCatalogEntryOverlayJa {
  nameJa?: string;
  descriptionJa?: string;
  usageJa?: string;
  contrastJa?: string;
}

export interface IpaCatalogOverlay {
  version?: string;
  locale: 'en' | 'ja';
  voqsProvenance?: {
    title: string;
    author: string;
    citation: string;
    license: string;
  };
  exampleNotes?: Record<string, string>;
  charts?: Record<string, Record<string, IpaChartOverlayEntry>>;
  entries?: Record<string, IpaCatalogEntryOverlayJa>;
}

const ipaOverlayCache = new Map<'en' | 'ja', IpaCatalogOverlay | null>();
const ipaOverlayPending = new Map<'en' | 'ja', Promise<IpaCatalogOverlay | null>>();

export function getCachedIpaCatalogOverlay(locale: AppLocale): IpaCatalogOverlay | null {
  if (locale === 'zh-CN') return null;
  return ipaOverlayCache.get(locale) ?? null;
}

export async function loadIpaCatalogOverlay(locale: AppLocale): Promise<IpaCatalogOverlay | null> {
  if (locale === 'zh-CN') return null;
  if (ipaOverlayCache.has(locale)) return ipaOverlayCache.get(locale) ?? null;
  const existing = ipaOverlayPending.get(locale);
  if (existing) return existing;
  const base = (import.meta.env?.BASE_URL ?? '/').replace(/\/?$/, '/');
  const file = locale === 'en' ? 'data/ipa-plus-catalog.charts.en.json' : 'data/ipa-plus-catalog.ja.json';
  const task = fetch(`${base}${file}`)
    .then(async (resp) => {
      if (!resp.ok) return null;
      const data = (await resp.json()) as IpaCatalogOverlay;
      ipaOverlayCache.set(locale, data);
      return data;
    })
    .catch(() => null)
    .finally(() => {
      ipaOverlayPending.delete(locale);
    });
  ipaOverlayPending.set(locale, task);
  return task;
}

export function applyIpaChartOverlay<T extends {
  id: string;
  title?: string;
  subtitle?: string;
  columnGroups?: Array<{ label: string; span: number }>;
  columns?: string[];
  rows?: Array<{ label: string; [key: string]: unknown }>;
  groups?: Array<{ label: string; hint?: string; [key: string]: unknown }>;
}>(chart: T, ov?: IpaChartOverlayEntry): T {
  if (!ov) return chart;
  return {
    ...chart,
    ...(ov.title !== undefined ? { title: ov.title } : {}),
    ...(ov.subtitle !== undefined ? { subtitle: ov.subtitle } : {}),
    ...(chart.columnGroups && ov.columnGroups
      ? { columnGroups: chart.columnGroups.map((cg, i) => ({ ...cg, label: ov.columnGroups![i] ?? cg.label })) }
      : {}),
    ...(chart.columns && ov.columns
      ? { columns: chart.columns.map((c, i) => ov.columns![i] ?? c) }
      : {}),
    ...(chart.rows && ov.rows
      ? { rows: chart.rows.map((r, i) => ({ ...r, label: ov.rows![i] ?? r.label })) }
      : {}),
    ...(chart.groups && ov.groups
      ? {
          groups: chart.groups.map((g, i) => ({
            ...g,
            label: ov.groups![i]?.label ?? g.label,
            ...(ov.groups![i]?.hint !== undefined ? { hint: ov.groups![i].hint } : {}),
          })),
        }
      : {}),
  };
}

export interface QuickIpaGroup {
  label: string;
  category: QuickIpaItem['category'];
  items: QuickIpaItem[];
}

export interface QuickIpaChartSpec {
  kind: string;
  id: string;
  ids?: string[];
  rows?: {
    label: string;
    cells: { ids: string[]; rows?: string[][] }[];
  }[];
}

export interface QuickIpaCatalog {
  entries: { id: string; insertText: string; display: string; nameZh: string; nameEn?: string; nameJa?: string; isExample?: boolean }[];
  charts: {
    ipa: QuickIpaChartSpec[];
    extipa?: QuickIpaChartSpec[];
  };
}

export function localizedQuickIpaName(entry: { nameZh: string; nameEn?: string; nameJa?: string }): string {
  const loc = currentLocale.value;
  if (loc === 'en') return entry.nameEn || entry.nameZh;
  if (loc === 'ja') return entry.nameJa || entry.nameEn || entry.nameZh;
  return entry.nameZh;
}

const CHAO_SUPERSCRIPT_ITEMS: readonly QuickIpaItem[] = [
  { entryId: 'chao-tone-5', symbol: '⁵', display: '⁵', get nameZh() { return t('research.ipa.quick.chao5'); }, category: 'tone' },
  { entryId: 'chao-tone-4', symbol: '⁴', display: '⁴', get nameZh() { return t('research.ipa.quick.chao4'); }, category: 'tone' },
  { entryId: 'chao-tone-3', symbol: '³', display: '³', get nameZh() { return t('research.ipa.quick.chao3'); }, category: 'tone' },
  { entryId: 'chao-tone-2', symbol: '²', display: '²', get nameZh() { return t('research.ipa.quick.chao2'); }, category: 'tone' },
  { entryId: 'chao-tone-1', symbol: '¹', display: '¹', get nameZh() { return t('research.ipa.quick.chao1'); }, category: 'tone' },
];

const TIMED_PAUSE_ITEM: QuickIpaItem = {
  entryId: 'extipa-timed-pause',
  symbol: '(0.5s)',
  display: '(0.5s)',
  get nameZh() { return t('research.ipa.quick.timedPause'); },
  category: 'prosody',
};

const PROSODY_STRESS_LENGTH_SYMBOLS = new Set(['ˈ', 'ˌ', 'ː', 'ˑ', '\u0306']);

export const FALLBACK_TONE_GROUPS: readonly QuickIpaGroup[] = [
  {
    get label() { return t('research.ipa.quick.group.chaoBars'); },
    category: 'tone',
    items: [
      { entryId: 'ipa-tones-001', symbol: '˥', display: '˥', get nameZh() { return t('research.ipa.quick.tone.extraHighBar'); }, category: 'tone' },
      { entryId: 'ipa-tones-004', symbol: '˦', display: '˦', get nameZh() { return t('research.ipa.quick.tone.highBar'); }, category: 'tone' },
      { entryId: 'ipa-tones-007', symbol: '˧', display: '˧', get nameZh() { return t('research.ipa.quick.tone.midBar'); }, category: 'tone' },
      { entryId: 'ipa-tones-010', symbol: '˨', display: '˨', get nameZh() { return t('research.ipa.quick.tone.lowBar'); }, category: 'tone' },
      { entryId: 'ipa-tones-013', symbol: '˩', display: '˩', get nameZh() { return t('research.ipa.quick.tone.extraLowBar'); }, category: 'tone' },
      { entryId: 'ipa-tones-016', symbol: '˩˥', display: '˩˥', get nameZh() { return t('research.ipa.quick.tone.risingBar'); }, category: 'tone' },
      { entryId: 'ipa-tones-019', symbol: '˥˩', display: '˥˩', get nameZh() { return t('research.ipa.quick.tone.fallingBar'); }, category: 'tone' },
      { entryId: 'ipa-tones-022', symbol: '˦˥', display: '˦˥', get nameZh() { return t('research.ipa.quick.tone.highRisingBar'); }, category: 'tone' },
      { entryId: 'ipa-tones-025', symbol: '˩˨', display: '˩˨', get nameZh() { return t('research.ipa.quick.tone.lowRisingBar'); }, category: 'tone' },
      { entryId: 'ipa-tones-028', symbol: '˧˦˧', display: '˧˦˧', get nameZh() { return t('research.ipa.quick.tone.risingFallingBar'); }, category: 'tone' },
      ...CHAO_SUPERSCRIPT_ITEMS,
    ],
  },
  {
    get label() { return t('research.ipa.quick.group.toneMarks'); },
    category: 'tone',
    items: [
      { entryId: 'ipa-tones-002', symbol: '̋', display: '◌̋', get nameZh() { return t('research.ipa.quick.tone.extraHighMark'); }, category: 'tone' },
      { entryId: 'ipa-tones-005', symbol: '́', display: '◌́', get nameZh() { return t('research.ipa.quick.tone.highMark'); }, category: 'tone' },
      { entryId: 'ipa-tones-008', symbol: '̄', display: '◌̄', get nameZh() { return t('research.ipa.quick.tone.midMark'); }, category: 'tone' },
      { entryId: 'ipa-tones-011', symbol: '̀', display: '◌̀', get nameZh() { return t('research.ipa.quick.tone.lowMark'); }, category: 'tone' },
      { entryId: 'ipa-tones-014', symbol: '̏', display: '◌̏', get nameZh() { return t('research.ipa.quick.tone.extraLowMark'); }, category: 'tone' },
      { entryId: 'ipa-tones-017', symbol: '̌', display: '◌̌', get nameZh() { return t('research.ipa.quick.tone.risingMark'); }, category: 'tone' },
      { entryId: 'ipa-tones-020', symbol: '̂', display: '◌̂', get nameZh() { return t('research.ipa.quick.tone.fallingMark'); }, category: 'tone' },
      { entryId: 'ipa-tones-023', symbol: '᷄', display: '◌᷄', get nameZh() { return t('research.ipa.quick.tone.highRisingMark'); }, category: 'tone' },
      { entryId: 'ipa-tones-026', symbol: '᷅', display: '◌᷅', get nameZh() { return t('research.ipa.quick.tone.lowRisingMark'); }, category: 'tone' },
      { entryId: 'ipa-tones-029', symbol: '᷈', display: '◌᷈', get nameZh() { return t('research.ipa.quick.tone.risingFallingMark'); }, category: 'tone' },
    ],
  },
  {
    get label() { return t('research.ipa.quick.group.toneSteps'); },
    category: 'tone',
    items: [
      { entryId: 'ipa-tones-031', symbol: 'ꜜ', display: 'ꜜ', get nameZh() { return t('research.ipa.quick.tone.downstep'); }, category: 'tone' },
      { entryId: 'ipa-tones-032', symbol: 'ꜛ', display: 'ꜛ', get nameZh() { return t('research.ipa.quick.tone.upstep'); }, category: 'tone' },
      { entryId: 'ipa-tones-033', symbol: '↗', display: '↗', get nameZh() { return t('research.ipa.quick.tone.globalRise'); }, category: 'tone' },
      { entryId: 'ipa-tones-034', symbol: '↘', display: '↘', get nameZh() { return t('research.ipa.quick.tone.globalFall'); }, category: 'tone' },
    ],
  },
];

export const FALLBACK_PROSODY_GROUPS: readonly QuickIpaGroup[] = [
  {
    get label() { return t('research.ipa.quick.group.stressLength'); },
    category: 'prosody',
    items: [
      { entryId: 'ipa-suprasegmentals-001', symbol: 'ˈ', display: 'ˈ', get nameZh() { return t('research.ipa.quick.supra.primaryStress'); }, category: 'prosody' },
      { entryId: 'ipa-suprasegmentals-003', symbol: 'ˌ', display: 'ˌ', get nameZh() { return t('research.ipa.quick.supra.secondaryStress'); }, category: 'prosody' },
      { entryId: 'ipa-suprasegmentals-004', symbol: 'ː', display: 'ː', get nameZh() { return t('research.ipa.quick.supra.long'); }, category: 'prosody' },
      { entryId: 'ipa-suprasegmentals-006', symbol: 'ˑ', display: 'ˑ', get nameZh() { return t('research.ipa.quick.supra.halfLong'); }, category: 'prosody' },
      { entryId: 'ipa-suprasegmentals-008', symbol: '̆', display: '◌̆', get nameZh() { return t('research.ipa.quick.supra.extraShort'); }, category: 'prosody' },
    ],
  },
  {
    get label() { return t('research.ipa.quick.group.pauseLink'); },
    category: 'prosody',
    items: [
      { entryId: 'ipa-suprasegmentals-012', symbol: '.', display: '.', get nameZh() { return t('research.ipa.quick.supra.syllableBreak'); }, category: 'prosody' },
      { entryId: 'ipa-suprasegmentals-014', symbol: '‿', display: '‿', get nameZh() { return t('research.ipa.quick.supra.linking'); }, category: 'prosody' },
      { entryId: 'ipa-suprasegmentals-010', symbol: '|', display: '|', get nameZh() { return t('research.ipa.quick.supra.minorGroup'); }, category: 'prosody' },
      { entryId: 'ipa-suprasegmentals-011', symbol: '‖', display: '‖', get nameZh() { return t('research.ipa.quick.supra.majorGroup'); }, category: 'prosody' },
      { entryId: 'extipa-rhythm-001', symbol: '(.)', display: '(.)', get nameZh() { return t('research.ipa.quick.shortPause'); }, category: 'prosody' },
      { entryId: 'extipa-rhythm-002', symbol: '(..)', display: '(..)', get nameZh() { return t('research.ipa.quick.mediumPause'); }, category: 'prosody' },
      { entryId: 'extipa-rhythm-003', symbol: '(...)', display: '(...)', get nameZh() { return t('research.ipa.quick.longPause'); }, category: 'prosody' },
      TIMED_PAUSE_ITEM,
    ],
  },
];

const simplePhone = /^[\p{Ll}\p{Lo}]̥?ʰ?ʼ?$/u;
const affricate = /^[\p{Ll}\p{Lo}][͜͡]?[\p{Ll}\p{Lo}]̥?ʰ?ʼ?$/u;

export function quickIpaKey(symbol?: string): string {
  const base = normalizedPhone(symbol ?? '').replace(/[͜͡]/gu, '').replaceAll('g', 'ɡ');
  return canonicalizeAffricateIpa(base);
}

export function quickIpaAliases(symbol: string): string[] {
  return affricateEquivalenceVariants(symbol);
}

export function buildQuickIpaGroups(catalog: QuickIpaCatalog, overlay?: IpaCatalogOverlay | null): QuickIpaGroup[] {
  const entries = new Map(catalog.entries.map(entry => [entry.id, entry]));
  const jaEntries = overlay?.locale === 'ja' ? overlay.entries : undefined;
  const entryName = (entry: QuickIpaCatalog['entries'][number]) => {
    const jaName = jaEntries?.[entry.id]?.nameJa;
    return localizedQuickIpaName(jaName ? { ...entry, nameJa: jaName } : entry);
  };
  const ipaChartOv = overlay?.charts?.ipa;
  const seen = new Set<string>();
  function group(label: string, category: QuickIpaGroup['category'], ids: string[], allowAffricates = false): QuickIpaGroup {
    const items: QuickIpaItem[] = [];
    for (const id of ids) {
      const entry = entries.get(id);
      if (!entry) continue;
      const symbol = entry.insertText || entry.display;
      const spelling = normalizedPhone(symbol);
      if (!simplePhone.test(spelling) && !(allowAffricates && affricate.test(spelling))) continue;
      const key = quickIpaKey(symbol);
      if (seen.has(key)) continue;
      seen.add(key);
      items.push({
        entryId: id,
        symbol,
        nameZh: entryName(entry),
        nameEn: entry.nameEn,
        nameJa: jaEntries?.[entry.id]?.nameJa ?? entry.nameJa,
        category,
      });
    }
    const lateral = items.findIndex(item => item.symbol === 'l');
    if (lateral >= 0 && !seen.has('l̥')) {
      items.splice(lateral + 1, 0, { symbol: 'l̥', nameZh: t('research.ipa.quick.voicelessLateral'), category });
      seen.add('l̥');
    }
    return { label, category, items };
  }
  const groups = catalog.charts.ipa.flatMap(chart => {
    const overlaid = applyIpaChartOverlay(chart, ipaChartOv?.[chart.id]);
    return overlaid.kind === 'vowels'
      ? [group(t('research.ipa.quick.group.monophthongs'), 'vowel', overlaid.ids ?? [])]
      : overlaid.kind === 'matrix'
        ? (overlaid.rows ?? []).map((row, rowIdx) => {
          const origLabel = chart.rows?.[rowIdx]?.label ?? row.label;
          const isAffricateRow = origLabel.endsWith('塞擦音') || /affricate/i.test(row.label) || row.label.includes('破擦音');
          return group(row.label, 'consonant',
            row.cells.flatMap(cell => [...cell.ids, ...(cell.rows?.flat() ?? [])]),
            isAffricateRow);
        })
        : [];
  });
  const markIds = catalog.charts.ipa.find(chart => chart.kind === 'list' && chart.id === 'diacritics')?.ids ?? [];
  groups.push({
    label: t('research.ipa.quick.group.diacritics'),
    category: 'diacritic',
    items: markIds.flatMap(id => {
      const entry = entries.get(id);
      return entry?.insertText && !entry.isExample ? [{
        entryId: id, symbol: entry.insertText, display: entry.display, nameZh: entryName(entry), category: 'diacritic',
      }] : [];
    }),
  });

  const toneIds = catalog.charts.ipa.find(chart => chart.kind === 'list' && chart.id === 'tones')?.ids ?? [];
  const toneEntries: QuickIpaItem[] = toneIds.flatMap(id => {
    const entry = entries.get(id);
    return entry?.insertText && !entry.isExample ? [{
      entryId: id, symbol: entry.insertText, display: entry.display, nameZh: entryName(entry), category: 'tone' as const,
    }] : [];
  });
  const chaoBars: QuickIpaItem[] = [];
  const toneMarks: QuickIpaItem[] = [];
  const toneSteps: QuickIpaItem[] = [];
  for (const item of toneEntries) {
    if (/[˥˦˧˨˩]/u.test(item.symbol)) chaoBars.push(item);
    else if (/\p{Mn}/u.test(item.symbol)) toneMarks.push(item);
    else toneSteps.push(item);
  }
  groups.push(
    { label: t('research.ipa.quick.group.chaoBars'), category: 'tone', items: [...chaoBars, ...CHAO_SUPERSCRIPT_ITEMS] },
    { label: t('research.ipa.quick.group.toneMarks'), category: 'tone', items: toneMarks },
    { label: t('research.ipa.quick.group.toneSteps'), category: 'tone', items: toneSteps },
  );

  const supraIds = catalog.charts.ipa.find(chart => chart.kind === 'list' && chart.id === 'suprasegmentals')?.ids ?? [];
  const supraEntries: QuickIpaItem[] = supraIds.flatMap(id => {
    const entry = entries.get(id);
    return entry?.insertText && !entry.isExample ? [{
      entryId: id, symbol: entry.insertText, display: entry.display, nameZh: entryName(entry), category: 'prosody' as const,
    }] : [];
  });
  const stressAndLength = supraEntries.filter(item => PROSODY_STRESS_LENGTH_SYMBOLS.has(item.symbol));
  const boundarySupra = supraEntries.filter(item => !PROSODY_STRESS_LENGTH_SYMBOLS.has(item.symbol));
  const extPauseIds = new Set(['extipa-rhythm-001', 'extipa-rhythm-002', 'extipa-rhythm-003']);
  const rhythmIds = catalog.charts.extipa?.find(chart => chart.kind === 'list' && chart.id === 'rhythm')?.ids ?? [];
  const pauseEntries: QuickIpaItem[] = rhythmIds.flatMap(id => {
    if (!extPauseIds.has(id)) return [];
    const entry = entries.get(id);
    return entry?.insertText && !entry.isExample ? [{
      entryId: id, symbol: entry.insertText, display: entry.display, nameZh: entryName(entry), category: 'prosody' as const,
    }] : [];
  });
  groups.push(
    { label: t('research.ipa.quick.group.stressLength'), category: 'prosody', items: stressAndLength },
    { label: t('research.ipa.quick.group.pauseLink'), category: 'prosody', items: [...boundarySupra, ...pauseEntries, TIMED_PAUSE_ITEM] },
  );

  return groups.filter(group => group.items.length > 0);
}

export function findQuickIpaTake(references: IpaReference[], item: QuickIpaItem) {
  const key = quickIpaKey(item.symbol);
  for (const reference of matchingIpaReferences(references, quickIpaAliases(item.symbol), false)) {
    for (let index = 0; index < reference.phones.length; index++) {
      const phone = reference.phones[index];
      if (quickIpaKey(phone.label) !== key || phone.end_s <= phone.start_s) continue;
      if (item.category === 'vowel') return { reference, start: phone.start_s, end: phone.end_s };
      const left = reference.phones[index - 1];
      const right = reference.phones[index + 1];
      if (left && right && quickIpaKey(left.label) === 'a' && quickIpaKey(right.label) === 'a'
        && left.end_s > left.start_s && right.end_s > right.start_s
        && Math.abs(phone.start_s - left.end_s) <= .02 && Math.abs(right.start_s - phone.end_s) <= .02) {
        return { reference, start: left.start_s, end: right.end_s };
      }
    }
  }
  return undefined;
}

export function canSynthesizeQuickIpa(symbol: string): boolean {
  // The physical VTL synthesizer supplies pulmonic airflow.
  return !/[ɓɗᶑʄɠʛʘǀǃǁǂ]/u.test(symbol);
}

export function buildQuickIpaClip(item: QuickIpaItem, speaker: string, voiceId: string, durationScale = 1): Clip {
  const isVowel = item.category === 'vowel';
  const ipa = isVowel ? [item.symbol] : ['a', item.symbol, 'a'];
  const endSmp = msToSamples((isVowel ? 480 : 660) * durationScale);
  const id = 'quick-ipa';
  const segments = buildSegmentsForSyllable(id, ipa, 0, endSmp, speaker);
  const targetIndex = isVowel ? 0 : 1;
  segments[targetIndex] = replaceSegmentIpa(segments[targetIndex], item.symbol, speaker, item.entryId);
  if (!isVowel) {
    segments[2].role = 'nucleus';
    segments[2].elastic = true;
  }
  const phonation: PhonationAnchor[] = normalizedPhone(item.symbol).includes('̥') && !phoneTraits(item.symbol).nasal
    ? [
        { id: 'voiceless', t_smp: segments[targetIndex].start_smp, regime: 'whisper', blend: 1 },
        ...(isVowel ? [] : [{ id: 'voiced', t_smp: segments[2].start_smp, regime: 'modal' as const, blend: 1 }]),
      ]
    : [];
  const syllable: Syllable = {
    id,
    text: ipa.join(''),
    ipa,
    nucleus_index: 0,
    start_smp: 0,
    end_smp: endSmp,
    anchor: { policy: 'speech_timing', lead_ms: null, bias_ms: 0 },
    segments,
    targets: [],
    overrides: { poses: [], pressure: [], f0_resid: [], glottis: [] },
  };
  return {
    id, kind: 'phrase', voice_id: voiceId, start_smp: 0, end_smp: endSmp, syllable_order: [id], syllables: { [id]: syllable },
    ...(phonation.length ? { annotation_controls: {
      phonation_anchor_order: phonation.map(anchor => anchor.id),
      phonation_anchors: Object.fromEntries(phonation.map(anchor => [anchor.id, anchor])),
      f0_pins: [],
    } } : {}),
  };
}
