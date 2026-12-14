import { msToSamples, type Clip, type PhonationAnchor, type Syllable } from '@vocalcut/core';
import { matchingIpaReferences, type IpaReference } from '@/data/ipa-reference-library';
import { affricateEquivalenceVariants, canonicalizeAffricateIpa, normalizedPhone, phoneTraits } from '@/data/ipa-segments';
import { buildSegmentsForSyllable, replaceSegmentIpa, type QuickIpaItem } from './research-utils';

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
  entries: { id: string; insertText: string; display: string; nameZh: string; isExample?: boolean }[];
  charts: {
    ipa: QuickIpaChartSpec[];
    extipa?: QuickIpaChartSpec[];
  };
}

const CHAO_SUPERSCRIPT_ITEMS: readonly QuickIpaItem[] = [
  { entryId: 'chao-tone-5', symbol: '⁵', display: '⁵', nameZh: '五度超高调上标 5', category: 'tone' },
  { entryId: 'chao-tone-4', symbol: '⁴', display: '⁴', nameZh: '五度高调上标 4', category: 'tone' },
  { entryId: 'chao-tone-3', symbol: '³', display: '³', nameZh: '五度中调上标 3', category: 'tone' },
  { entryId: 'chao-tone-2', symbol: '²', display: '²', nameZh: '五度低调上标 2', category: 'tone' },
  { entryId: 'chao-tone-1', symbol: '¹', display: '¹', nameZh: '五度超低调上标 1', category: 'tone' },
];

const TIMED_PAUSE_ITEM: QuickIpaItem = {
  entryId: 'extipa-timed-pause',
  symbol: '(0.5s)',
  display: '(0.5s)',
  nameZh: '定时停顿（可改秒/毫秒）',
  category: 'prosody',
};

const PROSODY_STRESS_LENGTH_SYMBOLS = new Set(['ˈ', 'ˌ', 'ː', 'ˑ', '\u0306']);

export const FALLBACK_TONE_GROUPS: readonly QuickIpaGroup[] = [
  {
    label: '五度调符',
    category: 'tone',
    items: [
      { entryId: 'ipa-tones-001', symbol: '˥', display: '˥', nameZh: '超高调（调符）', category: 'tone' },
      { entryId: 'ipa-tones-004', symbol: '˦', display: '˦', nameZh: '高调（调符）', category: 'tone' },
      { entryId: 'ipa-tones-007', symbol: '˧', display: '˧', nameZh: '中调（调符）', category: 'tone' },
      { entryId: 'ipa-tones-010', symbol: '˨', display: '˨', nameZh: '低调（调符）', category: 'tone' },
      { entryId: 'ipa-tones-013', symbol: '˩', display: '˩', nameZh: '超低调（调符）', category: 'tone' },
      { entryId: 'ipa-tones-016', symbol: '˩˥', display: '˩˥', nameZh: '升调（调符）', category: 'tone' },
      { entryId: 'ipa-tones-019', symbol: '˥˩', display: '˥˩', nameZh: '降调（调符）', category: 'tone' },
      { entryId: 'ipa-tones-022', symbol: '˦˥', display: '˦˥', nameZh: '高升调（调符）', category: 'tone' },
      { entryId: 'ipa-tones-025', symbol: '˩˨', display: '˩˨', nameZh: '低升调（调符）', category: 'tone' },
      { entryId: 'ipa-tones-028', symbol: '˧˦˧', display: '˧˦˧', nameZh: '升降调（调符）', category: 'tone' },
      ...CHAO_SUPERSCRIPT_ITEMS,
    ],
  },
  {
    label: '声调附加记号',
    category: 'tone',
    items: [
      { entryId: 'ipa-tones-002', symbol: '̋', display: '◌̋', nameZh: '超高调（附加记号）', category: 'tone' },
      { entryId: 'ipa-tones-005', symbol: '́', display: '◌́', nameZh: '高调（附加记号）', category: 'tone' },
      { entryId: 'ipa-tones-008', symbol: '̄', display: '◌̄', nameZh: '中调（附加记号）', category: 'tone' },
      { entryId: 'ipa-tones-011', symbol: '̀', display: '◌̀', nameZh: '低调（附加记号）', category: 'tone' },
      { entryId: 'ipa-tones-014', symbol: '̏', display: '◌̏', nameZh: '超低调（附加记号）', category: 'tone' },
      { entryId: 'ipa-tones-017', symbol: '̌', display: '◌̌', nameZh: '升调（附加记号）', category: 'tone' },
      { entryId: 'ipa-tones-020', symbol: '̂', display: '◌̂', nameZh: '降调（附加记号）', category: 'tone' },
      { entryId: 'ipa-tones-023', symbol: '᷄', display: '◌᷄', nameZh: '高升调（附加记号）', category: 'tone' },
      { entryId: 'ipa-tones-026', symbol: '᷅', display: '◌᷅', nameZh: '低升调（附加记号）', category: 'tone' },
      { entryId: 'ipa-tones-029', symbol: '᷈', display: '◌᷈', nameZh: '升降调（附加记号）', category: 'tone' },
    ],
  },
  {
    label: '阶调与语调',
    category: 'tone',
    items: [
      { entryId: 'ipa-tones-031', symbol: 'ꜜ', display: 'ꜜ', nameZh: '降阶', category: 'tone' },
      { entryId: 'ipa-tones-032', symbol: 'ꜛ', display: 'ꜛ', nameZh: '升阶', category: 'tone' },
      { entryId: 'ipa-tones-033', symbol: '↗', display: '↗', nameZh: '整体上升', category: 'tone' },
      { entryId: 'ipa-tones-034', symbol: '↘', display: '↘', nameZh: '整体下降', category: 'tone' },
    ],
  },
];

export const FALLBACK_PROSODY_GROUPS: readonly QuickIpaGroup[] = [
  {
    label: '重音与音长',
    category: 'prosody',
    items: [
      { entryId: 'ipa-suprasegmentals-001', symbol: 'ˈ', display: 'ˈ', nameZh: '主重音', category: 'prosody' },
      { entryId: 'ipa-suprasegmentals-003', symbol: 'ˌ', display: 'ˌ', nameZh: '次重音', category: 'prosody' },
      { entryId: 'ipa-suprasegmentals-004', symbol: 'ː', display: 'ː', nameZh: '长', category: 'prosody' },
      { entryId: 'ipa-suprasegmentals-006', symbol: 'ˑ', display: 'ˑ', nameZh: '半长', category: 'prosody' },
      { entryId: 'ipa-suprasegmentals-008', symbol: '̆', display: '◌̆', nameZh: '超短', category: 'prosody' },
    ],
  },
  {
    label: '停顿与连读',
    category: 'prosody',
    items: [
      { entryId: 'ipa-suprasegmentals-012', symbol: '.', display: '.', nameZh: '音节间隔', category: 'prosody' },
      { entryId: 'ipa-suprasegmentals-014', symbol: '‿', display: '‿', nameZh: '连接(间隔不出现)', category: 'prosody' },
      { entryId: 'ipa-suprasegmentals-010', symbol: '|', display: '|', nameZh: '小(音步)组块', category: 'prosody' },
      { entryId: 'ipa-suprasegmentals-011', symbol: '‖', display: '‖', nameZh: '大(语调)组块', category: 'prosody' },
      { entryId: 'extipa-rhythm-001', symbol: '(.)', display: '(.)', nameZh: '短停顿 (80 ms)', category: 'prosody' },
      { entryId: 'extipa-rhythm-002', symbol: '(..)', display: '(..)', nameZh: '中等停顿 (180 ms)', category: 'prosody' },
      { entryId: 'extipa-rhythm-003', symbol: '(...)', display: '(...)', nameZh: '长停顿 (350 ms)', category: 'prosody' },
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

export function buildQuickIpaGroups(catalog: QuickIpaCatalog): QuickIpaGroup[] {
  const entries = new Map(catalog.entries.map(entry => [entry.id, entry]));
  const seen = new Set<string>();
  function group(label: string, category: QuickIpaGroup['category'], ids: string[]): QuickIpaGroup {
    const items: QuickIpaItem[] = [];
    for (const id of ids) {
      const entry = entries.get(id);
      if (!entry) continue;
      const symbol = entry.insertText || entry.display;
      const spelling = normalizedPhone(symbol);
      if (!simplePhone.test(spelling) && !(label.endsWith('塞擦音') && affricate.test(spelling))) continue;
      const key = quickIpaKey(symbol);
      if (seen.has(key)) continue;
      seen.add(key);
      items.push({ entryId: id, symbol, nameZh: entry.nameZh, category });
    }
    if (label === '边近音' && !seen.has('l̥')) {
      const lateral = items.findIndex(item => item.symbol === 'l');
      if (lateral >= 0) {
        items.splice(lateral + 1, 0, { symbol: 'l̥', nameZh: '清齿龈边近音', category });
        seen.add('l̥');
      }
    }
    return { label, category, items };
  }
  const groups = catalog.charts.ipa.flatMap(chart => chart.kind === 'vowels'
    ? [group('单元音', 'vowel', chart.ids ?? [])]
    : chart.kind === 'matrix'
      ? (chart.rows ?? []).map(row => group(row.label, 'consonant',
        row.cells.flatMap(cell => [...cell.ids, ...(cell.rows?.flat() ?? [])])))
      : []);
  const markIds = catalog.charts.ipa.find(chart => chart.kind === 'list' && chart.id === 'diacritics')?.ids ?? [];
  groups.push({
    label: '附加符号',
    category: 'diacritic',
    items: markIds.flatMap(id => {
      const entry = entries.get(id);
      return entry?.insertText && !entry.isExample ? [{
        entryId: id, symbol: entry.insertText, display: entry.display, nameZh: entry.nameZh, category: 'diacritic',
      }] : [];
    }),
  });

  const toneIds = catalog.charts.ipa.find(chart => chart.kind === 'list' && chart.id === 'tones')?.ids ?? [];
  const toneEntries: QuickIpaItem[] = toneIds.flatMap(id => {
    const entry = entries.get(id);
    return entry?.insertText && !entry.isExample ? [{
      entryId: id, symbol: entry.insertText, display: entry.display, nameZh: entry.nameZh, category: 'tone' as const,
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
    { label: '五度调符', category: 'tone', items: [...chaoBars, ...CHAO_SUPERSCRIPT_ITEMS] },
    { label: '声调附加记号', category: 'tone', items: toneMarks },
    { label: '阶调与语调', category: 'tone', items: toneSteps },
  );

  const supraIds = catalog.charts.ipa.find(chart => chart.kind === 'list' && chart.id === 'suprasegmentals')?.ids ?? [];
  const supraEntries: QuickIpaItem[] = supraIds.flatMap(id => {
    const entry = entries.get(id);
    return entry?.insertText && !entry.isExample ? [{
      entryId: id, symbol: entry.insertText, display: entry.display, nameZh: entry.nameZh, category: 'prosody' as const,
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
      entryId: id, symbol: entry.insertText, display: entry.display, nameZh: entry.nameZh, category: 'prosody' as const,
    }] : [];
  });
  groups.push(
    { label: '重音与音长', category: 'prosody', items: stressAndLength },
    { label: '停顿与连读', category: 'prosody', items: [...boundarySupra, ...pauseEntries, TIMED_PAUSE_ITEM] },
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
