import {
  STOP_RIGID_FLOOR,
  samplesToMs,
  type SegmentAnchor,
} from '@vocalcut/core';
import { findSyllableNucleusIndex } from '@/components/research/research-utils';
import {
  normalizedPhone,
  phoneTraits,
  splitDiphthongParts,
  splitPhoneNotation,
} from '@/data/ipa-segments';
import { resolveClClosureIpa, type LyricRow } from './arranger-edit';
import { t } from '@/i18n';

export interface IpaEnvelope {
  /** Leading prosodic symbols (`ˈ`, `ˌ`, `ꜛ`, `ꜜ`) */
  leading: string;
  /** Segmental IPA body */
  body: string;
  /** Trailing tone bars, sandhi bars, superscript digits, parenthesized sandhi tones, and liaison `‿` */
  trailing: string;
}

export interface SyllableStructure {
  envelope: IpaEnvelope;
  phones: string[];
  /** `0 .. consonantOnsetEnd - 1` = true consonantal onset (excluding medials/glides) */
  consonantOnsetEnd: number;
  /** `0 .. nucleusIndex - 1` = all pre-nucleus phones (including medials/glides) */
  nucleusIndex: number;
  /** `nucleusIndex + 1 .. phones.length - 1` = post-nucleus coda phones */
  codaStart: number;
}

export type OnsetBoundaryPolicy = 'consonant_only' | 'all_pre_nucleus';
export type OnsetDeleteTimingMode = 'fill_note' | 'keep_silence_gap';

export type PhonemeBatchOperation =
  | {
      kind: 'delete_onset';
      boundary: OnsetBoundaryPolicy;
      timingMode: OnsetDeleteTimingMode;
    }
  | {
      kind: 'replace_onset';
      replacementIpa: string;
      boundary: OnsetBoundaryPolicy;
      includeZeroOnset: boolean;
      preserveEqualLengthBoundaries?: boolean;
    }
  | { kind: 'replace_syllable'; replacementIpa: string }
  | {
      kind: 'replace_rime';
      replacementIpa: string;
      /** Keep medials / glides (韵头) and replace only nucleus + coda (韵腹 + 韵尾). */
      keepMedial: boolean;
    }
  | { kind: 'keep_nucleus_only'; splitMergedDiphthong?: boolean }
  | { kind: 'delete_coda'; splitMergedDiphthong?: boolean }
  | { kind: 'replace_coda'; replacementIpa: string; splitMergedDiphthong?: boolean }
  | { kind: 'mute_syllable' };

export type BatchSkipReason = 'zero_onset' | 'no_coda' | 'unchanged' | 'control_row' | 'missing_ipa';

export interface BatchTransformPreviewItem {
  rowId: string;
  char: string;
  beforeIpa: string;
  afterIpa: string;
  changed: boolean;
  muted?: boolean;
  leadingSilenceMs?: number;
  skipReason?: BatchSkipReason;
}

export type LyricRowBatchPatch = Partial<
  Pick<
    LyricRow,
    | 'ipa'
    | 'choices'
    | 'phoneBoundaries'
    | 'predictedPhoneMs'
    | 'leadingSilenceMs'
    | 'mutedSilence'
    | 'experimentSourceIpa'
  >
>;

export type BatchTransformPlan =
  | {
      ok: true;
      changedCount: number;
      skippedCount: number;
      previews: BatchTransformPreviewItem[];
      allPreviews: BatchTransformPreviewItem[];
      patches: Map<string, LyricRowBatchPatch>;
    }
  | { ok: false; error: string };

export interface CompiledSyllableTimingHint {
  startSmp: number;
  noteStartSmp: number;
  segments: readonly SegmentAnchor[];
}

export type PhonemeBatchTab = 'onset' | 'rime' | 'syllable';

export interface PhonemeBatchPreset {
  id: string;
  label: string;
  title: string;
  tab: PhonemeBatchTab;
  operation: PhonemeBatchOperation;
}

export const PHONEME_BATCH_PRESETS: readonly PhonemeBatchPreset[] = [
  {
    id: 'strip-onset',
    get label() { return t('studio.pbatch.preset.noOnset.label'); },
    get title() { return t('studio.pbatch.preset.noOnset.title'); },
    tab: 'onset',
    operation: { kind: 'delete_onset', boundary: 'consonant_only', timingMode: 'fill_note' },
  },
  {
    id: 'onset-m',
    get label() { return t('studio.pbatch.preset.onsetM.label'); },
    get title() { return t('studio.pbatch.preset.onsetM.title'); },
    tab: 'onset',
    operation: { kind: 'replace_onset', replacementIpa: 'm', boundary: 'consonant_only', includeZeroOnset: true },
  },
  {
    id: 'onset-l',
    get label() { return t('studio.pbatch.preset.onsetL.label'); },
    get title() { return t('studio.pbatch.preset.onsetL.title'); },
    tab: 'onset',
    operation: { kind: 'replace_onset', replacementIpa: 'l', boundary: 'consonant_only', includeZeroOnset: true },
  },
  {
    id: 'onset-p',
    get label() { return t('studio.pbatch.preset.onsetP.label'); },
    get title() { return t('studio.pbatch.preset.onsetP.title'); },
    tab: 'onset',
    operation: { kind: 'replace_onset', replacementIpa: 'p', boundary: 'consonant_only', includeZeroOnset: true },
  },
  {
    id: 'rime-a',
    get label() { return t('studio.pbatch.preset.rimeA.label'); },
    get title() { return t('studio.pbatch.preset.rimeA.title'); },
    tab: 'rime',
    operation: { kind: 'replace_rime', replacementIpa: 'a', keepMedial: false },
  },
  {
    id: 'delex-a',
    get label() { return t('studio.pbatch.preset.delexA.label'); },
    get title() { return t('studio.pbatch.preset.delexA.title'); },
    tab: 'syllable',
    operation: { kind: 'replace_syllable', replacementIpa: 'a' },
  },
  {
    id: 'nucleus-only',
    get label() { return t('studio.pbatch.preset.nucleusOnly.label'); },
    get title() { return t('studio.pbatch.preset.nucleusOnly.title'); },
    tab: 'rime',
    operation: { kind: 'keep_nucleus_only', splitMergedDiphthong: true },
  },
];

const LEADING_SUPRA_RE = /^[ˈˌꜛꜜ]+/u;
const TRAILING_SUPRA_RE =
  /(?:(?:[˩˨˧˦˥꜒꜓꜔꜕꜖][\u0330\u0324]*|[⁰¹²³⁴⁵])+(?:⁻(?:[˩˨˧˦˥꜒꜓꜔꜕꜖][\u0330\u0324]*|[⁰¹²³⁴⁵])+)?(?:\((?:[˩˨˧˦˥꜒꜓꜔꜕꜖][\u0330\u0324]*|[⁰¹²³⁴⁵\s])+\))?|(?:\((?:[˩˨˧˦˥꜒꜓꜔꜕꜖][\u0330\u0324]*|[⁰¹²³⁴⁵\s])+\)))?‿?$/u;
const HIGH_MEDIAL_BASES = new Set(['i', 'u', 'y', 'ɪ', 'ʏ', 'ʊ', 'ɨ', 'ʉ', 'ɯ']);
const PURE_GLIDE_BASES = new Set(['j', 'w', 'ɥ', 'ɰ', 'ʋ']);
const HOMORGANIC_GLIDE_FOLLOW: Readonly<Record<string, ReadonlySet<string>>> = {
  j: new Set(['i', 'ɪ', 'y', 'ʏ']),
  w: new Set(['u', 'ʊ', 'o']),
  ɥ: new Set(['y', 'ʏ']),
};
export const STOP_RIGID_MIN_MS = STOP_RIGID_FLOOR.closure_ms + STOP_RIGID_FLOOR.release_ms; // 11 ms

export const BATCH_ONSET_CHIPS = ['m', 'l', 'p', 'pʰ', 'b', 't', 's', 'k'] as const;
export const BATCH_SYLLABLE_CHIPS = ['a', 'ə', 'i', 'u', 'm̩', 'ma', 'ba', 'la'] as const;
export const BATCH_CODA_CHIPS = ['n', 'ŋ', 't̚', 'k̚'] as const;
export const BATCH_RIME_CHIPS = ['a', 'ə', 'i', 'u', 'y', 'an', 'aŋ', 'ai̯'] as const;

/** Split leading stress/step and trailing tone/sandhi/liaison envelope from an IPA string. */
export function splitIpaEnvelope(rawIpa: string): IpaEnvelope {
  const trimmed = String(rawIpa ?? '').trim();
  if (!trimmed) return { leading: '', body: '', trailing: '' };
  const leadMatch = LEADING_SUPRA_RE.exec(trimmed);
  const leading = leadMatch ? leadMatch[0] : '';
  const afterLead = trimmed.slice(leading.length);
  const trailMatch = TRAILING_SUPRA_RE.exec(afterLead);
  const trailing = trailMatch && trailMatch[0] ? trailMatch[0] : '';
  const body = trailing ? afterLead.slice(0, afterLead.length - trailing.length) : afterLead;
  return { leading, body, trailing };
}

export function isMedialOrGlidePhone(phone: string): boolean {
  const traits = phoneTraits(phone);
  if (traits.nonSyllabic) return true;
  if (traits.vowel && HIGH_MEDIAL_BASES.has(traits.base)) return true;
  if (PURE_GLIDE_BASES.has(traits.base) && !traits.fricative && !traits.stop && !traits.affricate) {
    return true;
  }
  return false;
}

function isNonSyllabicPart(part: string): boolean {
  const nfd = normalizedPhone(part);
  return nfd.includes('\u032f') || nfd.includes('\u0311') || phoneTraits(part).nonSyllabic;
}

/**
 * Analyze a syllable IPA string into consonantal onset, medial/pre-nucleus, nucleus, and coda spans.
 * Returns `null` when the segmental body has no parseable phonemes.
 */
export function analyzeSyllableStructure(rawIpa: string): SyllableStructure | null {
  const envelope = splitIpaEnvelope(rawIpa);
  const phones = splitPhoneNotation(envelope.body);
  if (!phones.length) return null;
  const nucleusIndex = Math.max(0, Math.min(phones.length - 1, findSyllableNucleusIndex(phones)));
  let consonantOnsetEnd = nucleusIndex;
  while (consonantOnsetEnd > 0 && isMedialOrGlidePhone(phones[consonantOnsetEnd - 1])) {
    consonantOnsetEnd--;
  }
  return {
    envelope,
    phones,
    consonantOnsetEnd,
    nucleusIndex,
    codaStart: nucleusIndex + 1,
  };
}

/** Validate user replacement IPA input strictly (reject empty or pure tone/punctuation inputs). */
export function validateReplacementIpaInput(
  raw: string,
  kind: 'onset' | 'syllable' | 'coda' | 'rime',
): { ok: true; clean: string; phones: string[] } | { ok: false; error: string } {
  const stripped = String(raw ?? '')
    .trim()
    .replace(/^[\[/［]+|[\]/］]+$/gu, '')
    .trim();
  const label = kind === 'onset'
    ? t('studio.pbatch.kind.onset')
    : kind === 'coda'
      ? t('studio.pbatch.kind.coda')
      : kind === 'rime'
        ? t('studio.pbatch.kind.rime')
        : t('studio.pbatch.kind.syllable');
  if (!stripped) {
    return { ok: false, error: t('studio.pbatch.errEmptyIpa', { kind: label }) };
  }
  const env = splitIpaEnvelope(stripped);
  const phones = splitPhoneNotation(env.body);
  if (!phones.length) {
    return { ok: false, error: t('studio.pbatch.errNoSegments', { kind: label, ipa: stripped }) };
  }
  if (stripped.toLowerCase() === 'sil' || phones.some((p) => p.toLowerCase() === 'sil')) {
    return { ok: false, error: t('studio.pbatch.errNoSil') };
  }
  return { ok: true, clean: phones.join(''), phones };
}

function isControlRow(row: LyricRow): boolean {
  return Boolean(row.instrumental || row.breath || row.clClosure || /^br$/iu.test(row.char.trim()));
}

export function stripRedundantHomorganicGlide(
  rimePhones: readonly string[],
  wasZeroConsonantOnset: boolean,
  boundary: OnsetBoundaryPolicy,
): string[] {
  if (!wasZeroConsonantOnset || boundary !== 'consonant_only' || rimePhones.length < 2) {
    return [...rimePhones];
  }
  const firstTraits = phoneTraits(rimePhones[0]);
  const secondTraits = phoneTraits(rimePhones[1]);
  const followSet = HOMORGANIC_GLIDE_FOLLOW[firstTraits.base];
  if (followSet && followSet.has(secondTraits.base)) {
    return rimePhones.slice(1);
  }
  return [...rimePhones];
}

export function extractCoreNucleus(phone: string, splitMergedDiphthong: boolean): string {
  if (!splitMergedDiphthong) return phone;
  const parts = splitDiphthongParts(phone);
  if (parts.length <= 1) return phone;
  const syllabic = parts.filter((part) => !isNonSyllabicPart(part));
  if (syllabic.length === 1) return syllabic[0];
  const pool = syllabic.length > 0 ? syllabic : parts;
  const nucIdx = findSyllableNucleusIndex(pool);
  return pool[nucIdx] ?? pool[0] ?? phone;
}

/** Split leading non-syllabic onglide parts (e.g. `u̯` in a merged `u̯a` token) off a merged nucleus token. */
export function splitLeadingDiphthongOnglide(phone: string): { onglide: string; rest: string } {
  const parts = splitDiphthongParts(phone);
  if (parts.length <= 1) return { onglide: '', rest: phone };
  let start = 0;
  while (start < parts.length - 1 && isNonSyllabicPart(parts[start])) {
    start++;
  }
  return start > 0
    ? { onglide: parts.slice(0, start).join(''), rest: parts.slice(start).join('') }
    : { onglide: '', rest: phone };
}

/**
 * Rime (韵母) replacement: keep the consonantal onset (and optionally medials / merged onglides),
 * then append the replacement phones. Tone envelopes are handled by the caller.
 * `keptCount` = number of original phones kept verbatim (excludes a split-off merged onglide).
 */
export function computeRimeReplacement(
  phones: readonly string[],
  consonantOnsetEnd: number,
  nucleusIndex: number,
  replacementPhones: readonly string[],
  keepMedial: boolean,
): { phones: string[]; keptCount: number } {
  const rimeStart = keepMedial ? nucleusIndex : consonantOnsetEnd;
  const head = phones.slice(0, rimeStart);
  const keptCount = head.length;
  if (keepMedial && phones[nucleusIndex] !== undefined) {
    const { onglide } = splitLeadingDiphthongOnglide(phones[nucleusIndex]);
    if (onglide) head.push(onglide);
  }
  return { phones: [...head, ...replacementPhones], keptCount };
}

export function stripTrailingDiphthongOffglide(phone: string, splitMergedDiphthong: boolean): { head: string; hadOffglide: boolean } {
  if (!splitMergedDiphthong) return { head: phone, hadOffglide: false };
  const parts = splitDiphthongParts(phone);
  if (parts.length <= 1) return { head: phone, hadOffglide: false };
  let end = parts.length;
  while (end > 1 && isNonSyllabicPart(parts[end - 1])) {
    end--;
  }
  if (end < parts.length) {
    return { head: parts.slice(0, end).join(''), hadOffglide: true };
  }
  return { head: phone, hadOffglide: false };
}

function computeOnBeatOnsetSilenceMs(
  hint: CompiledSyllableTimingHint | undefined,
  deletedCount: number,
): number {
  if (!hint || deletedCount <= 0 || hint.segments.length <= deletedCount) return 0;
  const firstKept = hint.segments[deletedCount];
  if (!firstKept) return 0;
  // Only preserve silence for the portion of the deleted onset occurring AFTER the note beat start.
  // When consonant preemption is active on a voiceless leading onset, firstKept.start_smp <= noteStartSmp -> 0 ms.
  const inNoteSmp = firstKept.start_smp - hint.noteStartSmp;
  if (inNoteSmp <= 0) return 0;
  return Math.max(0, Math.round(samplesToMs(inNoteSmp)));
}

export function selectRepresentativePreviews(all: readonly BatchTransformPreviewItem[], limit = 5): BatchTransformPreviewItem[] {
  if (all.length <= limit) return [...all];
  const picked: BatchTransformPreviewItem[] = [];
  const used = new Set<string>();
  const add = (item: BatchTransformPreviewItem | undefined) => {
    if (!item || used.has(item.rowId) || picked.length >= limit) return;
    used.add(item.rowId);
    picked.push(item);
  };
  add(all.find((x) => x.changed));
  add(all.find((x) => x.changed && /[jwɥiu]/.test(x.beforeIpa) && !used.has(x.rowId)));
  add(all.find((x) => !x.changed && x.skipReason === 'zero_onset'));
  add(all.find((x) => x.changed && /[ŋnmkpt̚]/.test(x.beforeIpa) && !used.has(x.rowId)));
  for (const item of all) {
    if (picked.length >= limit) break;
    add(item);
  }
  return picked;
}

/** Map a replacement operation to the validation label category used in error messages. */
export function replacementKindForOperation(
  kind: 'replace_onset' | 'replace_syllable' | 'replace_coda' | 'replace_rime',
): 'onset' | 'syllable' | 'coda' | 'rime' {
  if (kind === 'replace_onset') return 'onset';
  if (kind === 'replace_coda') return 'coda';
  if (kind === 'replace_rime') return 'rime';
  return 'syllable';
}

function nextChoicesForIpa(row: LyricRow, nextIpa: string): string[] {
  const list = [nextIpa, ...(row.choices ?? []).filter((c) => c && c !== nextIpa)];
  return list.slice(0, 8);
}

/**
 * Pure planner for Arranger phoneme batch operations (onset delete/replace, syllable replace/nucleus/coda/mute).
 * Never mutates input rows; also synchronizes adjacent Japanese/SVP `cl` geminate closure rows automatically.
 */
export function planPhonemeBatchTransform(
  rows: readonly LyricRow[],
  op: PhonemeBatchOperation,
  options: {
    targetRowIds?: ReadonlySet<string>;
    compiledSyllables?: ReadonlyMap<string, CompiledSyllableTimingHint>;
  } = {},
): BatchTransformPlan {
  let validatedPhones: string[] = [];
  let validatedClean = '';
  if (op.kind === 'replace_onset' || op.kind === 'replace_syllable' || op.kind === 'replace_coda' || op.kind === 'replace_rime') {
    const v = validateReplacementIpaInput(op.replacementIpa, replacementKindForOperation(op.kind));
    if (!v.ok) return v;
    validatedPhones = v.phones;
    validatedClean = v.clean;
  }

  const patches = new Map<string, LyricRowBatchPatch>();
  const allPreviews: BatchTransformPreviewItem[] = [];
  const nextIpaByIndex = new Map<number, string>();
  let changedCount = 0;
  let skippedCount = 0;

  for (let rowIdx = 0; rowIdx < rows.length; rowIdx++) {
    const row = rows[rowIdx];
    if (options.targetRowIds && !options.targetRowIds.has(row.id)) continue;
    if (isControlRow(row)) continue;

    const rawIpa = row.ipa.trim();
    if (!rawIpa && !row.mutedSilence) {
      skippedCount++;
      allPreviews.push({
        rowId: row.id,
        char: row.char,
        beforeIpa: '',
        afterIpa: '',
        changed: false,
        skipReason: 'missing_ipa',
      });
      continue;
    }

    const baseBeforeIpa = row.ipa;
    const sourceSnapshot = row.experimentSourceIpa ?? row.ipa;

    if (op.kind === 'mute_syllable') {
      if (row.mutedSilence) {
        skippedCount++;
        allPreviews.push({
          rowId: row.id,
          char: row.char,
          beforeIpa: baseBeforeIpa,
          afterIpa: t('studio.pbatch.silLabel'),
          changed: false,
          muted: true,
          skipReason: 'unchanged',
        });
        continue;
      }
      changedCount++;
      patches.set(row.id, {
        mutedSilence: true,
        leadingSilenceMs: undefined,
        phoneBoundaries: undefined,
        predictedPhoneMs: undefined,
        experimentSourceIpa: sourceSnapshot,
      });
      allPreviews.push({
        rowId: row.id,
        char: row.char,
        beforeIpa: baseBeforeIpa,
        afterIpa: t('studio.pbatch.silLabel'),
        changed: true,
        muted: true,
      });
      continue;
    }

    const struct = analyzeSyllableStructure(rawIpa);
    if (!struct) {
      skippedCount++;
      allPreviews.push({
        rowId: row.id,
        char: row.char,
        beforeIpa: baseBeforeIpa,
        afterIpa: baseBeforeIpa,
        changed: false,
        skipReason: 'missing_ipa',
      });
      continue;
    }

    const { envelope, phones, consonantOnsetEnd, nucleusIndex, codaStart } = struct;
    let nextPhones: string[] = phones;
    let nextLeadingSilenceMs: number | undefined = undefined;
    let preserveBounds = false;
    let skipReason: BatchSkipReason | undefined;

    if (op.kind === 'delete_onset') {
      const onsetEnd = op.boundary === 'consonant_only' ? consonantOnsetEnd : nucleusIndex;
      if (onsetEnd <= 0 || onsetEnd >= phones.length) {
        skipReason = 'zero_onset';
      } else {
        nextPhones = phones.slice(onsetEnd);
        if (op.timingMode === 'keep_silence_gap') {
          const ms = computeOnBeatOnsetSilenceMs(options.compiledSyllables?.get(row.id), onsetEnd);
          nextLeadingSilenceMs = ms > 0 ? ms : undefined;
        }
      }
    } else if (op.kind === 'replace_onset') {
      const onsetEnd = op.boundary === 'consonant_only' ? consonantOnsetEnd : nucleusIndex;
      if (onsetEnd <= 0 && !op.includeZeroOnset) {
        skipReason = 'zero_onset';
      } else {
        const rawRime = phones.slice(onsetEnd);
        const cleanRime = stripRedundantHomorganicGlide(rawRime, onsetEnd === 0, op.boundary);
        nextPhones = [...validatedPhones, ...cleanRime];
        if (
          op.preserveEqualLengthBoundaries
          && row.phoneBoundaries?.ipa === row.ipa
          && nextPhones.length === phones.length
        ) {
          // Enforce rigid stop floor (10 ms closure + 1 ms release = 11 ms) strictly without silent clamping
          const hint = options.compiledSyllables?.get(row.id);
          const durList = row.phoneBoundaries.durationsMs;
          for (let k = 0; k < nextPhones.length; k++) {
            const tr = phoneTraits(nextPhones[k]);
            if (!tr.stop) continue;
            const segMs = durList?.[k]
              ?? (hint?.segments[k] ? samplesToMs(hint.segments[k].end_smp - hint.segments[k].start_smp) : undefined);
            if (segMs !== undefined && segMs < STOP_RIGID_MIN_MS - 1e-3) {
              return {
                ok: false,
                error: t('studio.pbatch.errStopMinMs', {
                  char: row.char,
                  phone: nextPhones[k],
                  ms: segMs.toFixed(1),
                  minMs: STOP_RIGID_MIN_MS,
                }),
              };
            }
          }
          preserveBounds = true;
        }
      }
    } else if (op.kind === 'replace_syllable') {
      nextPhones = [...validatedPhones];
    } else if (op.kind === 'replace_rime') {
      nextPhones = computeRimeReplacement(phones, consonantOnsetEnd, nucleusIndex, validatedPhones, op.keepMedial).phones;
    } else if (op.kind === 'keep_nucleus_only') {
      const core = extractCoreNucleus(phones[nucleusIndex], op.splitMergedDiphthong !== false);
      nextPhones = [core];
    } else if (op.kind === 'delete_coda') {
      const splitDiph = op.splitMergedDiphthong !== false;
      const hasCodaPhones = codaStart < phones.length;
      const nucSplit = stripTrailingDiphthongOffglide(phones[nucleusIndex], splitDiph);
      if (!hasCodaPhones && !nucSplit.hadOffglide) {
        skipReason = 'no_coda';
      } else {
        nextPhones = [...phones.slice(0, nucleusIndex), nucSplit.head];
      }
    } else if (op.kind === 'replace_coda') {
      const splitDiph = op.splitMergedDiphthong !== false;
      const nucSplit = stripTrailingDiphthongOffglide(phones[nucleusIndex], splitDiph);
      nextPhones = [...phones.slice(0, nucleusIndex), nucSplit.head, ...validatedPhones];
    }

    if (skipReason) {
      skippedCount++;
      allPreviews.push({
        rowId: row.id,
        char: row.char,
        beforeIpa: baseBeforeIpa,
        afterIpa: baseBeforeIpa,
        changed: false,
        skipReason,
      });
      continue;
    }

    const nextBody = op.kind === 'replace_syllable' ? validatedClean : nextPhones.join('');
    const nextIpa = `${envelope.leading}${nextBody}${envelope.trailing}`;
    const wasMuted = Boolean(row.mutedSilence);
    const sameSilence = (row.leadingSilenceMs ?? undefined) === nextLeadingSilenceMs;
    if (nextIpa === row.ipa && !wasMuted && sameSilence) {
      skippedCount++;
      allPreviews.push({
        rowId: row.id,
        char: row.char,
        beforeIpa: baseBeforeIpa,
        afterIpa: nextIpa,
        changed: false,
        skipReason: 'unchanged',
      });
      continue;
    }

    changedCount++;
    nextIpaByIndex.set(rowIdx, nextIpa);
    const patch: LyricRowBatchPatch = {
      ipa: nextIpa,
      choices: nextChoicesForIpa(row, nextIpa),
      mutedSilence: undefined,
      leadingSilenceMs: nextLeadingSilenceMs,
      experimentSourceIpa: sourceSnapshot,
      predictedPhoneMs: undefined,
      phoneBoundaries: preserveBounds && row.phoneBoundaries
        ? { ...row.phoneBoundaries, ipa: nextIpa }
        : undefined,
    };
    patches.set(row.id, patch);
    allPreviews.push({
      rowId: row.id,
      char: row.char,
      beforeIpa: wasMuted ? t('studio.pbatch.wasMuted', { ipa: baseBeforeIpa }) : baseBeforeIpa,
      afterIpa: nextLeadingSilenceMs ? t('studio.pbatch.leadingSilence', { ms: nextLeadingSilenceMs, ipa: nextIpa }) : nextIpa,
      changed: true,
      leadingSilenceMs: nextLeadingSilenceMs,
    });
  }

  // Synchronize preceding Japanese/SVP `cl` geminate closure rows when their following vocal syllable's onset changed
  for (let i = 0; i < rows.length - 1; i++) {
    const clRow = rows[i];
    if (!clRow.clClosure) continue;
    let nextIdx = i + 1;
    while (nextIdx < rows.length && (rows[nextIdx].instrumental || rows[nextIdx].breath || rows[nextIdx].clClosure)) {
      nextIdx++;
    }
    const nextIpa = nextIpaByIndex.get(nextIdx);
    if (!nextIpa) continue;
    const resolvedCl = resolveClClosureIpa(nextIpa);
    if (resolvedCl.ipa !== clRow.ipa) {
      patches.set(clRow.id, {
        ipa: resolvedCl.ipa,
        choices: resolvedCl.choices,
        experimentSourceIpa: clRow.experimentSourceIpa ?? clRow.ipa,
        phoneBoundaries: undefined,
        predictedPhoneMs: undefined,
      });
    }
  }

  return {
    ok: true,
    changedCount,
    skippedCount,
    previews: selectRepresentativePreviews(allPreviews, 5),
    allPreviews,
    patches,
  };
}

/** Restore original pre-experiment IPA snapshots and clear temporary silence / mute flags cleanly. */
export function planRestoreExperimentIpa(
  rows: readonly LyricRow[],
  targetRowIds?: ReadonlySet<string>,
): BatchTransformPlan {
  const patches = new Map<string, LyricRowBatchPatch>();
  const allPreviews: BatchTransformPreviewItem[] = [];
  let changedCount = 0;
  let skippedCount = 0;

  for (const row of rows) {
    if (targetRowIds && !targetRowIds.has(row.id)) continue;
    const hasSnapshot = typeof row.experimentSourceIpa === 'string' && row.experimentSourceIpa.length > 0;
    const hasExpState = hasSnapshot || Boolean(row.mutedSilence) || (row.leadingSilenceMs ?? 0) > 0;
    if (!hasExpState) {
      skippedCount++;
      continue;
    }
    const restoredIpa = hasSnapshot ? row.experimentSourceIpa! : row.ipa;
    changedCount++;
    patches.set(row.id, {
      ipa: restoredIpa,
      choices: nextChoicesForIpa(row, restoredIpa),
      mutedSilence: undefined,
      leadingSilenceMs: undefined,
      experimentSourceIpa: undefined,
      phoneBoundaries: undefined,
      predictedPhoneMs: undefined,
    });
    if (!row.clClosure) {
      allPreviews.push({
        rowId: row.id,
        char: row.char,
        beforeIpa: row.mutedSilence ? t('studio.pbatch.silLabel') : row.ipa,
        afterIpa: restoredIpa,
        changed: true,
      });
    }
  }

  // Also restore any `cl` closure rows that only changed because a following target row changed
  if (targetRowIds) {
    for (let i = 0; i < rows.length - 1; i++) {
      const clRow = rows[i];
      if (!clRow.clClosure || patches.has(clRow.id) || !clRow.experimentSourceIpa) continue;
      let nextIdx = i + 1;
      while (nextIdx < rows.length && (rows[nextIdx].instrumental || rows[nextIdx].breath || rows[nextIdx].clClosure)) {
        nextIdx++;
      }
      if (nextIdx < rows.length && targetRowIds.has(rows[nextIdx].id)) {
        patches.set(clRow.id, {
          ipa: clRow.experimentSourceIpa,
          choices: nextChoicesForIpa(clRow, clRow.experimentSourceIpa),
          experimentSourceIpa: undefined,
          phoneBoundaries: undefined,
          predictedPhoneMs: undefined,
        });
      }
    }
  }

  return {
    ok: true,
    changedCount,
    skippedCount,
    previews: selectRepresentativePreviews(allPreviews, 5),
    allPreviews,
    patches,
  };
}
