import { triggerDownload } from '@/components/modals/download';
import { normalizedPhone, poseLookupIpa, splitPhoneNotation, stripDottedCirclePlaceholders, phoneTraits, writtenToneLevels } from '@/data/ipa-segments';
import { speechPhoneDurations, speechStopTiming } from '@/data/speech-timing';
import { ref } from 'vue';
import {
  SAMPLE_RATE_HZ,
  msToSamples,
  samplesToMs,
  type PhonationRegime,
  type SegmentAnchor,
  type TractParamName,
} from '@vocalcut/core';
import { defaultTractParams, tractArray19ToRecord, tractRecordToArray19 } from '@/stores/workbench';
import { getProtectedIpaPose, ipaPoseKey, getSelectedIpaPoseMatch, getSelectedIpaPoseParams, selectedIpaPoseSetId, RECORDED_IPA_SET_ID } from '@/data/ipa-pose-sets';
import {
  applyJd2DiacriticModifiers,
  cloneTractExtras,
  DEFAULT_TRACT_EXTRAS,
  resolvePtbIpaPose,
  type PtbSourceHints,
  type TractPoseExtras,
} from '@/data/ptb-ipa-presets';
import type { SelectOption } from '@/components/common/CustomSelect.vue';
import { t } from '@/i18n';

export const SPEAKER_OPTIONS: ReadonlyArray<SelectOption<string>> = [
  { value: 'JD2', get label() { return t('research.speaker.jd2'); }, badge: 'VTL 2.4' },
];

/** Shared in-memory registry for dragging corpus files from ResearchMainView into ResearchTimeline. */
export const corpusDragFileRegistry = new Map<string, File>();
export const CORPUS_DRAG_MIME = 'application/x-vocalcut-corpus-id';

export interface PhonationLaneMeta {
  regime: PhonationRegime;
  shortLabel: string;
  enLabel: string;
  laneIdx: number;
}

export interface QuickIpaItem {
  symbol: string;
  display?: string;
  nameZh: string;
  nameEn?: string;
  nameJa?: string;
  category: 'vowel' | 'consonant' | 'diacritic' | 'tone' | 'prosody';
  entryId?: string;
}

const IPA_FAVORITES_KEY = 'vocalcut.ipa-favorites';
export function ipaFavoriteKey(item: Pick<QuickIpaItem, 'entryId' | 'symbol'>): string {
  if (item.entryId) return item.entryId;
  return `sym:${normalizedPhone(item.symbol).replace(/[͜͡]/gu, '').replaceAll('g', 'ɡ')}`;
}
const ipaFavorites = ref<QuickIpaItem[]>([]);
try {
  const saved: unknown = JSON.parse(localStorage.getItem(IPA_FAVORITES_KEY) ?? '[]');
  if (Array.isArray(saved)) {
    ipaFavorites.value = saved.filter((item): item is QuickIpaItem =>
      typeof item?.symbol === 'string' && typeof item?.nameZh === 'string');
  }
} catch {
  // The collection remains available for this session if storage is unavailable.
}
export { ipaFavorites };

export function toggleIpaFavorite(item: QuickIpaItem): void {
  const key = ipaFavoriteKey(item);
  ipaFavorites.value = ipaFavorites.value.some((saved) => ipaFavoriteKey(saved) === key)
    ? ipaFavorites.value.filter((saved) => ipaFavoriteKey(saved) !== key)
    : [...ipaFavorites.value, item];
  try {
    localStorage.setItem(IPA_FAVORITES_KEY, JSON.stringify(ipaFavorites.value));
  } catch {
    // The in-memory collection is still editable.
  }
}

export const QUICK_IPA_ITEMS: readonly QuickIpaItem[] = [
  // Vowels (poses resolved exclusively from real PhoneticToolbox calibrated factory presets)
  { symbol: 'i', get nameZh() { return t('research.ipa.fallback.i'); }, category: 'vowel' },
  { symbol: 'y', get nameZh() { return t('research.ipa.fallback.y'); }, category: 'vowel' },
  { symbol: 'e', get nameZh() { return t('research.ipa.fallback.e'); }, category: 'vowel' },
  { symbol: 'ɛ', get nameZh() { return t('research.ipa.fallback.eps'); }, category: 'vowel' },
  { symbol: 'a', get nameZh() { return t('research.ipa.fallback.a'); }, category: 'vowel' },
  { symbol: 'ɑ', get nameZh() { return t('research.ipa.fallback.alpha'); }, category: 'vowel' },
  { symbol: 'ɒ', get nameZh() { return t('research.ipa.fallback.turnedAlpha'); }, category: 'vowel' },
  { symbol: 'ɔ', get nameZh() { return t('research.ipa.fallback.openO'); }, category: 'vowel' },
  { symbol: 'o', get nameZh() { return t('research.ipa.fallback.o'); }, category: 'vowel' },
  { symbol: 'u', get nameZh() { return t('research.ipa.fallback.u'); }, category: 'vowel' },
  { symbol: 'ɯ', get nameZh() { return t('research.ipa.fallback.turnedM'); }, category: 'vowel' },
  { symbol: 'ə', get nameZh() { return t('research.ipa.fallback.schwa'); }, category: 'vowel' },
  { symbol: 'ɤ', get nameZh() { return t('research.ipa.fallback.ramshorn'); }, category: 'vowel' },
  { symbol: 'ɐ', get nameZh() { return t('research.ipa.fallback.turnedA'); }, category: 'vowel' },
  { symbol: 'aʊ', get nameZh() { return t('research.ipa.fallback.au'); }, category: 'vowel' },
  { symbol: 'eɪ', get nameZh() { return t('research.ipa.fallback.ei'); }, category: 'vowel' },
  // Consonants
  { symbol: 'p', get nameZh() { return t('research.ipa.fallback.p'); }, category: 'consonant' },
  { symbol: 'b', get nameZh() { return t('research.ipa.fallback.b'); }, category: 'consonant' },
  { symbol: 'm', get nameZh() { return t('research.ipa.fallback.m'); }, category: 'consonant' },
  { symbol: 'f', get nameZh() { return t('research.ipa.fallback.f'); }, category: 'consonant' },
  { symbol: 't', get nameZh() { return t('research.ipa.fallback.t'); }, category: 'consonant' },
  { symbol: 'd', get nameZh() { return t('research.ipa.fallback.d'); }, category: 'consonant' },
  { symbol: 'n', get nameZh() { return t('research.ipa.fallback.n'); }, category: 'consonant' },
  { symbol: 'l', get nameZh() { return t('research.ipa.fallback.l'); }, category: 'consonant' },
  { symbol: 's', get nameZh() { return t('research.ipa.fallback.s'); }, category: 'consonant' },
  { symbol: 'ʂ', get nameZh() { return t('research.ipa.fallback.sRet'); }, category: 'consonant' },
  { symbol: 'ɕ', get nameZh() { return t('research.ipa.fallback.cCurl'); }, category: 'consonant' },
  { symbol: 'tɕ', get nameZh() { return t('research.ipa.fallback.tc'); }, category: 'consonant' },
  { symbol: 'k', get nameZh() { return t('research.ipa.fallback.k'); }, category: 'consonant' },
  { symbol: 'x', get nameZh() { return t('research.ipa.fallback.x'); }, category: 'consonant' },
  { symbol: 'ŋ', get nameZh() { return t('research.ipa.fallback.ng'); }, category: 'consonant' },
  { symbol: 'w', get nameZh() { return t('research.ipa.fallback.w'); }, category: 'consonant' },
  // Diacritics & VoQS
  { symbol: 'ã', get nameZh() { return t('research.ipa.fallback.aNasal'); }, category: 'diacritic' },
  { symbol: 't̚', get nameZh() { return t('research.ipa.fallback.tUnrel'); }, category: 'diacritic' },
  { symbol: 'p̚', get nameZh() { return t('research.ipa.fallback.pUnrel'); }, category: 'diacritic' },
  { symbol: 'k̚', get nameZh() { return t('research.ipa.fallback.kUnrel'); }, category: 'diacritic' },
  { symbol: 'a̤', get nameZh() { return t('research.ipa.fallback.aBreathy'); }, category: 'diacritic' },
  { symbol: 'a̰', get nameZh() { return t('research.ipa.fallback.aCreaky'); }, category: 'diacritic' },
  { symbol: 'ə˞', get nameZh() { return t('research.ipa.fallback.rhoticSchwa'); }, category: 'diacritic' },
  { symbol: 'Ṽ', get nameZh() { return t('research.ipa.fallback.voqsNasal'); }, category: 'diacritic' },
  { symbol: 'L̞', get nameZh() { return t('research.ipa.fallback.voqsLowLarynx'); }, category: 'diacritic' },
  { symbol: 'L̝', get nameZh() { return t('research.ipa.fallback.voqsHighLarynx'); }, category: 'diacritic' },
  { symbol: 'Vʷ', get nameZh() { return t('research.ipa.fallback.voqsRound'); }, category: 'diacritic' },
  { symbol: 'Vˤ', get nameZh() { return t('research.ipa.fallback.voqsPhar'); }, category: 'diacritic' },
];

export interface CustomIpaPoseEntry {
  id: string;
  symbol: string;
  nameZh: string;
  system: 'ipa' | 'extipa' | 'voqs';
  params: Record<TractParamName, number>;
  extras?: TractPoseExtras;
  referenceRecordingId?: string;
  savedAt: number;
}

export interface FullIpaPoseResult {
  params: Record<TractParamName, number>;
  params19: number[];
  extras: TractPoseExtras;
  source?: PtbSourceHints;
  f0_hz?: number;
}

const CUSTOM_IPA_STORAGE_KEY = 'vocalcut.customIpaPoses.v1';
const LINKED_VOWELS_STORAGE_KEY = 'vocalcut.ipaLinkedVowels.v1';

function loadInitialCustomPoses(): Record<string, CustomIpaPoseEntry> {
  try {
    const raw = localStorage.getItem(CUSTOM_IPA_STORAGE_KEY);
    if (!raw) return {};
    return JSON.parse(raw) as Record<string, CustomIpaPoseEntry>;
  } catch {
    return {};
  }
}

function loadInitialLinkedVowels(): Record<string, string> {
  try {
    const raw = localStorage.getItem(LINKED_VOWELS_STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    return Object.fromEntries(Object.entries(parsed).filter(([, v]) => typeof v === 'string')) as Record<string, string>;
  } catch {
    return {};
  }
}

export const customIpaPoses = ref<Record<string, CustomIpaPoseEntry>>(loadInitialCustomPoses());
export const linkedVowelRecordings = ref<Record<string, string>>(loadInitialLinkedVowels());

function persistLinkedVowels(): void {
  try {
    localStorage.setItem(LINKED_VOWELS_STORAGE_KEY, JSON.stringify(linkedVowelRecordings.value));
  } catch {
    // ignore quota error
  }
}

export function getLinkedVowelRecording(entryId: string, setId = selectedIpaPoseSetId.value): string | undefined {
  const k = customPoseKey(entryId, setId);
  return linkedVowelRecordings.value[k] ?? customIpaPoses.value[k]?.referenceRecordingId;
}

export function setLinkedVowelRecording(entryId: string, recordingId: string | undefined, setId = selectedIpaPoseSetId.value): void {
  const k = customPoseKey(entryId, setId);
  const next = { ...linkedVowelRecordings.value };
  if (recordingId) next[k] = recordingId;
  else delete next[k];
  linkedVowelRecordings.value = next;
  persistLinkedVowels();
}

export function clearLinkedVowelRecordingsForSet(setId: string): void {
  const prefix = setId === RECORDED_IPA_SET_ID ? null : `${setId}::`;
  const next = { ...linkedVowelRecordings.value };
  let changed = false;
  for (const k of Object.keys(next)) {
    if (prefix ? k.startsWith(prefix) : !k.includes('::')) {
      delete next[k];
      changed = true;
    }
  }
  if (changed) {
    linkedVowelRecordings.value = next;
    persistLinkedVowels();
  }
}

export function copyLinkedVowelRecordingsForSet(fromSetId: string, toSetId: string): void {
  if (fromSetId === toSetId) return;
  const fromPrefix = fromSetId === RECORDED_IPA_SET_ID ? null : `${fromSetId}::`;
  const next = { ...linkedVowelRecordings.value };
  let changed = false;
  for (const [k, recId] of Object.entries(linkedVowelRecordings.value)) {
    if (fromPrefix ? k.startsWith(fromPrefix) : !k.includes('::')) {
      const entryId = fromPrefix ? k.slice(fromPrefix.length) : k;
      next[customPoseKey(entryId, toSetId)] = recId;
      changed = true;
    }
  }
  if (changed) {
    linkedVowelRecordings.value = next;
    persistLinkedVowels();
  }
}

export function customPoseKey(id:string, setId = selectedIpaPoseSetId.value):string {
  return setId === RECORDED_IPA_SET_ID ? id : setId + '::' + id;
}

export function poseOverridesForSet(setId: string) {
  return Object.entries(customIpaPoses.value).filter(([key, entry]) => key === customPoseKey(entry.id, setId)).map(([,entry]) => JSON.parse(JSON.stringify(entry)) as CustomIpaPoseEntry);
}

export function saveCustomIpaPose(entry: CustomIpaPoseEntry, setId = selectedIpaPoseSetId.value): void {
  customIpaPoses.value = {
    ...customIpaPoses.value,
    [customPoseKey(entry.id, setId)]: {
      ...entry,
      params: { ...entry.params },
      extras: entry.extras ? cloneTractExtras(entry.extras) : undefined,
      savedAt: Date.now(),
    },
  };
  try {
    localStorage.setItem(CUSTOM_IPA_STORAGE_KEY, JSON.stringify(customIpaPoses.value));
  } catch {
    // ignore quota error
  }
}

export function deleteCustomIpaPose(id: string, setId = selectedIpaPoseSetId.value): void {
  const next = { ...customIpaPoses.value };
  delete next[customPoseKey(id, setId)];
  customIpaPoses.value = next;
  try {
    localStorage.setItem(CUSTOM_IPA_STORAGE_KEY, JSON.stringify(next));
  } catch {
    // ignore
  }
}

/**
 * Resolve full 19-D VTL parameters + 5 fine anatomical extras (`lip_width`, `larynx_height`,
 * `manual_root`, `tongue_shape`, `lip_shape`) from user custom overrides or real PhoneticToolbox
 * calibrated presets (`src/data/ptb-ipa-presets.ts`). Zero hand-coded heuristics.
 */
export function getFullPoseForIpa(symbol: string, entryId?: string, speaker = 'JD2', setId = selectedIpaPoseSetId.value): FullIpaPoseResult {
  const selectedMatch = getSelectedIpaPoseMatch(symbol, setId);
  const selectedPose = selectedMatch?.params ?? getSelectedIpaPoseParams(symbol, setId);
  const protectedKey = getProtectedIpaPose(symbol, setId) ? ipaPoseKey(symbol) : undefined;
  const custom = (entryId ? customIpaPoses.value[customPoseKey(entryId, setId)] : undefined)
    ?? Object.values(customIpaPoses.value).find(e =>
      e === customIpaPoses.value[customPoseKey(e.id, setId)] &&
      (e.symbol === symbol || (protectedKey !== undefined && ipaPoseKey(e.symbol) === protectedKey)));

  const ptb = resolvePtbIpaPose(symbol, speaker);

  if (custom) {
    const mergedParams = { ...defaultTractParams(), ...custom.params };
    return {
      params: mergedParams,
      params19: tractRecordToArray19(mergedParams),
      extras: custom.extras ? cloneTractExtras(custom.extras) : cloneTractExtras(ptb.extras),
      source: ptb.source ? { ...ptb.source } : undefined,
      f0_hz: ptb.f0_hz,
    };
  }

  if (selectedMatch) {
    const adjusted19 = selectedMatch.exact
      ? [...selectedMatch.params]
      : applyJd2DiacriticModifiers(symbol, selectedMatch.params);
    return {
      params: tractArray19ToRecord(adjusted19),
      params19: adjusted19,
      extras: cloneTractExtras(DEFAULT_TRACT_EXTRAS),
      source: ptb.source ? { ...ptb.source } : undefined,
      f0_hz: ptb.f0_hz,
    };
  }

  const useRecordedExtras = Boolean(selectedPose) || setId === RECORDED_IPA_SET_ID;
  const baseVec19 = selectedPose ?? ptb.params19;
  const needsModifierPass = !selectedPose && ptb.isFallback && !ptb.matchedName.includes('构型参考');
  const resolved19 = needsModifierPass ? applyJd2DiacriticModifiers(symbol, baseVec19) : [...baseVec19];
  return {
    params: tractArray19ToRecord(resolved19),
    params19: resolved19,
    extras: cloneTractExtras(useRecordedExtras ? DEFAULT_TRACT_EXTRAS : ptb.extras),
    source: ptb.source ? { ...ptb.source } : undefined,
    f0_hz: ptb.f0_hz,
  };
}

/**
 * Extract 5-field `TractPoseExtras` from a timeline `SegmentAnchor`, preferring explicitly saved
 * segment fields (`lip_width`, `larynx_height_cm`, `tongue_shape`, `lip_shape`) and filling any
 * missing field (including `manual_root`) from the calibrated PTB preset for `seg.ipa`.
 */
export function extractSegmentExtras(
  seg: SegmentAnchor | null | undefined,
  speaker = 'JD2',
): TractPoseExtras {
  const base = getFullPoseForIpa(seg?.ipa ?? 'ə', undefined, speaker).extras;
  if (!seg) return base;
  return cloneTractExtras({
    lip_width: typeof seg.lip_width === 'number' ? seg.lip_width : base.lip_width,
    larynx_height: typeof seg.larynx_height_cm === 'number' ? seg.larynx_height_cm : base.larynx_height,
    manual_root: seg.manual_root ?? base.manual_root,
    tongue_shape:
      Array.isArray(seg.tongue_shape) && seg.tongue_shape.length === 4
        ? (seg.tongue_shape as [number, number, number, number])
        : base.tongue_shape,
    lip_shape:
      Array.isArray(seg.lip_shape) && seg.lip_shape.length === 4
        ? (seg.lip_shape as [number, number, number, number])
        : base.lip_shape,
  });
}

export interface ImportedM27Frame {
  label: string;
  timeSec: number;
  params: Record<TractParamName, number>;
  f0Hz: number;
  prPa: number;
}

/** Shared handoff ref so M27 Reconstruct can send frames directly into Continuum Endpoint A/B */
export const m27ImportedEndpointA = ref<ImportedM27Frame | null>(null);
export const m27ImportedEndpointB = ref<ImportedM27Frame | null>(null);

export function extractToneLevels(ipa: string): string | undefined {
  return writtenToneLevels(ipa);
}

export function toneTarget(levels: string) {
  const first = Number(levels[0]);
  const last = Number(levels.at(-1));
  const bEnd = last === 5 ? 5 : last === 1 ? -3 : last === 4 ? 2.5 : 0.5;
  const slope = levels === '214' ? -3.5 : (last - first) * 2.5;
  return { m_st_per_s: slope, b_end_st: bEnd, lambda_per_s: 34, source: 'default' as const };
}

export function splitIpaToPhonemes(rawIpa: string): string[] {
  return splitPhoneNotation(rawIpa);
}

export interface BuildSyllableSegmentsOptions {
  segmentRatios?: readonly number[];
  speechPhoneMs?: readonly number[];
  segmentPoses?: ReadonlyArray<{
    ipa: string;
    params19: readonly number[];
    extras?: Partial<TractPoseExtras>;
  }>;
  larynxHeightOverrideCm?: number;
}

/** Allocation weights for callers supplying an external score or alignment. */
function legacyPhoneWeight(sym: string): number {
  if (sym === 'sil') return 100;
  const t = phoneTraits(sym);
  if ((t.vowel && !t.nonSyllabic) || t.syllabic) {
    return 135 * t.lengthScale;
  }
  if ((t.vowel && t.nonSyllabic) || ['j', 'w', 'ɥ', 'ɰ'].includes(t.base)) {
    return 55 * t.lengthScale;
  }
  if (t.stop && t.unreleased) {
    return 52 * t.lengthScale;
  }
  if (sym.includes('ʰ') || sym.includes('ʱ')) {
    return 78 * t.lengthScale;
  }
  return 65 * t.lengthScale;
}

/** Dynamically compute natural syllable duration (ms) from its phone inventory and suprasegmental scale. */
export function estimateSyllableNaturalDurationMs(
  ipaTokens: readonly string[],
  durationScale = 1.0,
  tempoScale = 1.0,
  phoneDurations = speechPhoneDurations(ipaTokens.length ? ipaTokens : ['ə']),
): number {
  const rawMs = phoneDurations.reduce((sum, ms) => sum + ms, 0);
  const floorMs = ipaTokens.reduce((sum, sym) => sum + (phoneTraits(sym).stop ? 12 : 15), 0);
  return Math.max(floorMs, Math.round(rawMs * durationScale * tempoScale));
}

function vowelSonorityRank(base: string): number {
  const lead = Array.from(base)[0] ?? '';
  if ('aᴀɑæɐɶɒ'.includes(lead)) return 3;
  if ('ɛɔœɜɞʌᴇeoøɤəɚɝɘɵ'.includes(lead)) return 2;
  return 1;
}

export function findSyllableNucleusIndex(phones: readonly string[]): number {
  if (!phones.length) return 0;
  const traits = phones.map(phoneTraits);
  let nucIdx = traits.findIndex(t => t.syllabic);
  if (nucIdx < 0) {
    let bestRank = -1;
    for (let i = 0; i < traits.length; i++) {
      if (!traits[i].vowel || traits[i].nonSyllabic) continue;
      const rank = vowelSonorityRank(traits[i].base);
      if (rank > bestRank) {
        bestRank = rank;
        nucIdx = i;
      }
    }
  }
  if (nucIdx < 0) nucIdx = phones.length > 1 ? 1 : 0;
  return Math.max(0, Math.min(phones.length - 1, nucIdx));
}

export function buildSegmentsForSyllable(
  sylId: string,
  ipaTokens: string[],
  startSmp: number,
  endSmp: number,
  speaker = 'JD2',
  setId = selectedIpaPoseSetId.value,
  options?: BuildSyllableSegmentsOptions,
): SegmentAnchor[] {
  const safeTokens = ipaTokens.length > 0 ? ipaTokens : ['ə'];
  const totalSmp = Math.max(safeTokens.length, endSmp - startSmp);
  const segCount = safeTokens.length;
  const traits = safeTokens.map(phoneTraits);
  const nucIdx = findSyllableNucleusIndex(safeTokens);

  const hasValidUserRatios =
    Boolean(options?.segmentRatios) &&
    options!.segmentRatios!.length === segCount &&
    options!.segmentRatios!.every((r) => Number.isFinite(r) && r > 0);

  const weights = hasValidUserRatios
    ? options!.segmentRatios!.map((r) => Math.max(0.02, r))
    : options?.speechPhoneMs ?? safeTokens.map((sym) => Math.max(12, legacyPhoneWeight(sym)));
  const weightSum = weights.reduce((a, b) => a + b, 0) || segCount;

  // Allocate integer sample widths proportionally while protecting stop/segment rigid floors when space permits
  const floors = traits.map((t) => (t.stop ? msToSamples(12) : msToSamples(15)));
  const totalFloor = floors.reduce((a, b) => a + b, 0);
  const rawWidths = weights.map((w) => Math.max(1, Math.round((totalSmp * w) / weightSum)));

  if (totalSmp >= totalFloor && segCount > 1) {
    for (let i = 0; i < segCount; i++) {
      if (rawWidths[i] < floors[i]) rawWidths[i] = floors[i];
    }
  }
  let curSum = rawWidths.reduce((a, b) => a + b, 0);
  let diff = totalSmp - curSum;
  let guard = 0;
  while (diff !== 0 && guard++ < 256) {
    if (diff > 0) {
      const targetIdx = nucIdx >= 0 && nucIdx < segCount ? nucIdx : 0;
      rawWidths[targetIdx] += diff;
      diff = 0;
    } else {
      // Shrink the segment with the largest slack above its floor
      let bestIdx = -1;
      let bestSlack = 0;
      for (let i = 0; i < segCount; i++) {
        const minAllowed = totalSmp >= totalFloor ? floors[i] : 1;
        const slack = rawWidths[i] - minAllowed;
        if (slack > bestSlack) {
          bestSlack = slack;
          bestIdx = i;
        }
      }
      if (bestIdx < 0) {
        bestIdx = rawWidths.indexOf(Math.max(...rawWidths));
        if (rawWidths[bestIdx] <= 1) break;
        const take = Math.min(-diff, rawWidths[bestIdx] - 1);
        rawWidths[bestIdx] -= take;
        diff += take;
      } else {
        const take = Math.min(-diff, bestSlack);
        rawWidths[bestIdx] -= take;
        diff += take;
      }
    }
  }

  let cursor = startSmp;
  return safeTokens.map((sym, idx) => {
    const s0 = cursor;
    const s1 = idx === segCount - 1 ? endSmp : Math.min(endSmp - (segCount - 1 - idx), s0 + Math.max(1, rawWidths[idx]));
    cursor = s1;
    const isStop = traits[idx].stop;
    const durMs = Math.max(11, samplesToMs(s1 - s0));
    const role: SegmentAnchor['role'] =
      sym === 'sil' ? 'rest' : idx < nucIdx ? 'onset' : idx === nucIdx ? 'nucleus' : 'coda';
    const voiced = sym === 'sil' ? false : traits[idx].voiced;
    const full = getFullPoseForIpa(sym === 'sil' ? 'ə' : poseLookupIpa(sym), undefined, speaker, setId);
    const savedPose = options?.segmentPoses?.[idx];
    const params19 =
      savedPose && Array.isArray(savedPose.params19) && savedPose.params19.length === 19
        ? [...savedPose.params19]
        : [...full.params19];
    const extras = savedPose?.extras
      ? cloneTractExtras({ ...full.extras, ...savedPose.extras })
      : full.extras;
    const larynxHeight =
      options?.larynxHeightOverrideCm !== undefined ? options.larynxHeightOverrideCm : extras.larynx_height;

    const closureMs = Math.max(10, Math.min(Math.max(10, Math.floor(durMs - 1)), Math.round(durMs * 0.6)));
    const remAfterClosure = Math.max(1, Math.floor(durMs - closureMs));
    const releaseMs = sym.endsWith('̚') || traits[idx].unreleased ? 1 : Math.max(1, Math.min(50, remAfterClosure, Math.round(durMs * 0.14)));
    const hasAsp = sym.includes('ʰ') || sym.includes('ʱ');
    const aspMs = hasAsp ? Math.max(0, Math.min(Math.max(0, remAfterClosure - releaseMs), Math.round(durMs * 0.26))) : 0;

    return {
      id: `${sylId}_seg_${idx}`,
      ipa: sym,
      start_smp: s0,
      end_smp: s1,
      role,
      elastic: !isStop && (role === 'nucleus' || (role === 'coda' && (traits[idx].vowel || traits[idx].nasal || traits[idx].sonorant))),
      voiced,
      params: params19,
      lip_width: extras.lip_width,
      larynx_height_cm: larynxHeight,
      manual_root: extras.manual_root,
      tongue_shape: [...extras.tongue_shape],
      lip_shape: [...extras.lip_shape],
      ...(isStop
        ? {
            stop_timing: options?.speechPhoneMs ? speechStopTiming(sym, durMs) : {
              closure_ms: closureMs,
              release_ms: releaseMs,
              aspiration_ms: aspMs,
              vot_ms: voiced ? -Math.min(10, closureMs) : hasAsp ? Math.min(38, releaseMs + aspMs) : Math.min(12, releaseMs + aspMs),
              auto_generated: true,
            },
          }
        : {}),
    };
  });
}

export function replaceSegmentIpa(segment: SegmentAnchor, symbol: string, speaker: string, entryId?: string): SegmentAnchor {
  const cleanSymbol = stripDottedCirclePlaceholders(symbol).replaceAll('\u25cc', '').trim() || symbol;
  if (cleanSymbol === 'sil') {
    const { params19, extras } = getFullPoseForIpa('ə', undefined, speaker);
    return {
      ...segment,
      ipa: 'sil',
      role: 'rest',
      voiced: false,
      elastic: false,
      params: [...params19],
      lip_width: extras.lip_width,
      larynx_height_cm: extras.larynx_height,
      tongue_shape: [...extras.tongue_shape],
      manual_root: extras.manual_root,
      lip_shape: [...extras.lip_shape],
      stop_timing: undefined,
    };
  }
  const poseIpa = poseLookupIpa(cleanSymbol);
  const { params19, extras } = getFullPoseForIpa(poseIpa, poseIpa === cleanSymbol ? entryId : undefined, speaker);
  const traits = phoneTraits(cleanSymbol);
  const { stop, voiced, aspirated, unreleased } = traits;
  const nextRole: SegmentAnchor['role'] =
    segment.role === 'rest'
      ? (traits.syllabic || (traits.vowel && !traits.nonSyllabic) ? 'nucleus' : 'onset')
      : segment.role;
  const durationMs = Math.max(11, samplesToMs(segment.end_smp - segment.start_smp));
  const closureMs = Math.max(10, Math.min(Math.max(10, Math.floor(durationMs - 1)), Math.floor(durationMs * 0.58)));
  const remAfterClosure = Math.max(1, Math.floor(durationMs - closureMs));
  const releaseMs = unreleased ? 1 : Math.max(1, Math.min(50, remAfterClosure, Math.floor(durationMs * 0.14)));
  const aspMs = aspirated ? Math.max(0, Math.min(Math.max(0, remAfterClosure - releaseMs), Math.floor(durationMs * 0.24))) : 0;
  const votMs = voiced
    ? -Math.min(10, closureMs)
    : aspirated
      ? Math.min(38, releaseMs + aspMs)
      : Math.min(12, releaseMs + aspMs);
  return {
    ...segment,
    ipa: cleanSymbol,
    role: nextRole,
    voiced,
    elastic: !stop && (nextRole === 'nucleus' || (nextRole === 'coda' && (traits.vowel || traits.nasal || traits.sonorant))),
    params: [...params19],
    lip_width: extras.lip_width,
    larynx_height_cm: extras.larynx_height,
    tongue_shape: [...extras.tongue_shape],
    manual_root: extras.manual_root,
    lip_shape: [...extras.lip_shape],
    stop_timing: stop ? {
      closure_ms: closureMs,
      release_ms: releaseMs,
      aspiration_ms: aspMs,
      vot_ms: votMs,
      auto_generated: true,
    } : undefined,
  };
}

export function formatTimecode(smp: number): string {
  if (!Number.isFinite(smp) || smp <= 0) return '00:00.00';
  const totalCs = Math.round((smp / SAMPLE_RATE_HZ) * 100);
  const mins = Math.floor(totalCs / 6000);
  const secCs = totalCs % 6000;
  const secs = Math.floor(secCs / 100);
  const cs = secCs % 100;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}.${String(cs).padStart(2, '0')}`;
}

export function blobToBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const result = String(reader.result ?? '');
      const idx = result.indexOf(',');
      resolve(idx >= 0 ? result.slice(idx + 1) : result);
    };
    reader.onerror = () => reject(reader.error ?? new Error('File read failed'));
    reader.readAsDataURL(blob);
  });
}

export { encodeMonoWavBase64 } from '@/data/wav-encoding';

export function downloadTextFile(filename: string, content: string, mime = 'application/json;charset=utf-8'): void {
  triggerDownload(new Blob([content], { type: mime }), filename);
}
