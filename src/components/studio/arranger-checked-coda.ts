import { isOldChineseLtcStd, isSiniticCheckedSyllable } from '@/data/speech-timing';
import { normalizedPhone, phoneTraits } from '@/data/ipa-segments';

export type CheckedCodaAction = 'keep' | 'omit' | 'release';
export type CheckedCodaBeforeConsonantMode = 'keep' | 'omit_all' | 'omit_selected';
export type CheckedCodaPresetId = 'default' | 'singing_smooth' | 'omit_all';

export interface CheckedCodaConsonantFilter {
  /** Stops and affricates (p/t/k/b/d/ɡ/ts/tɕ/tʂ/ʔ...). */
  obstruents: boolean;
  /** Oral and glottal fricatives (f/v/s/z/ɕ/ʂ/x/h...). */
  fricatives: boolean;
  /** Nasals, liquids, trills, approximants, and glides (m/n/ŋ/l/r/j/w...). */
  sonorants: boolean;
  /** Restrict omission to consonants sharing place of articulation with the stop coda. */
  homorganicOnly: boolean;
  /** Keep stop codas before homorganic consonants and omit before heterorganic ones (mutually exclusive with `homorganicOnly`). */
  keepHomorganic?: boolean;
}

export interface CheckedCodaPolicy {
  /** Apply rules to oral stop codas (-p̚/-t̚/-k̚/-q̚ and bare -p/-t/-k/-q). */
  applyOralStops: boolean;
  /** Apply rules to glottal stop codas (-ʔ). */
  applyGlottalStop: boolean;
  /** Also include Old Chinese rising-tone -ʔ and non-Sinitic final stops (e.g. English -t/-k). */
  includeNonCheckedStops: boolean;
  /** Action before an immediately following consonant (no rest gap). */
  beforeConsonant: CheckedCodaBeforeConsonantMode;
  /** Consonant-class filter when `beforeConsonant === 'omit_selected'`. */
  consonantFilter: CheckedCodaConsonantFilter;
  /** Action before an immediately following vowel (or glottal-onset vowel if enabled). */
  beforeVowel: CheckedCodaAction;
  /** Treat `ʔ + vowel/glide` (影母喉塞起音) as vowel-initial; strip juncture `ʔ` on release/liaison. */
  treatGlottalOnsetAsVowel: boolean;
  /** Action at phrase end or before a rest gap. */
  beforePause: CheckedCodaAction;
}

export const DEFAULT_CHECKED_CODA_FILTER: Readonly<CheckedCodaConsonantFilter> = {
  obstruents: true,
  fricatives: false,
  sonorants: false,
  homorganicOnly: false,
  keepHomorganic: false,
};

export const DEFAULT_CHECKED_CODA_POLICY: Readonly<CheckedCodaPolicy> = {
  applyOralStops: true,
  applyGlottalStop: true,
  includeNonCheckedStops: false,
  beforeConsonant: 'keep',
  consonantFilter: { ...DEFAULT_CHECKED_CODA_FILTER },
  beforeVowel: 'keep',
  treatGlottalOnsetAsVowel: true,
  beforePause: 'keep',
};

export function cloneCheckedCodaPolicy(policy?: Partial<CheckedCodaPolicy> | null): CheckedCodaPolicy {
  const f = policy?.consonantFilter;
  const beforeConsonant: CheckedCodaBeforeConsonantMode =
    policy?.beforeConsonant === 'omit_all' || policy?.beforeConsonant === 'omit_selected'
      ? policy.beforeConsonant
      : 'keep';
  const beforeVowel: CheckedCodaAction =
    policy?.beforeVowel === 'omit' || policy?.beforeVowel === 'release'
      ? policy.beforeVowel
      : 'keep';
  const beforePause: CheckedCodaAction =
    policy?.beforePause === 'omit' || policy?.beforePause === 'release'
      ? policy.beforePause
      : 'keep';
  return {
    applyOralStops: policy?.applyOralStops !== false,
    applyGlottalStop: policy?.applyGlottalStop !== false,
    includeNonCheckedStops: Boolean(policy?.includeNonCheckedStops),
    beforeConsonant,
    consonantFilter: (() => {
      const homorganicOnly = f ? Boolean(f.homorganicOnly) : DEFAULT_CHECKED_CODA_FILTER.homorganicOnly;
      const keepHomorganic = !homorganicOnly && (f ? Boolean(f.keepHomorganic) : Boolean(DEFAULT_CHECKED_CODA_FILTER.keepHomorganic));
      return {
        obstruents: f ? Boolean(f.obstruents) : DEFAULT_CHECKED_CODA_FILTER.obstruents,
        fricatives: f ? Boolean(f.fricatives) : DEFAULT_CHECKED_CODA_FILTER.fricatives,
        sonorants: f ? Boolean(f.sonorants) : DEFAULT_CHECKED_CODA_FILTER.sonorants,
        homorganicOnly,
        keepHomorganic,
      };
    })(),
    beforeVowel,
    treatGlottalOnsetAsVowel: policy?.treatGlottalOnsetAsVowel !== false,
    beforePause,
  };
}

export function isCheckedCodaPolicyActive(policy?: Partial<CheckedCodaPolicy> | null): boolean {
  if (!policy) return false;
  const norm = cloneCheckedCodaPolicy(policy);
  if (!norm.applyOralStops && !norm.applyGlottalStop) return false;
  return (
    norm.beforeConsonant !== 'keep'
    || norm.beforeVowel !== 'keep'
    || norm.beforePause !== 'keep'
  );
}

export function checkedCodaPolicyForPreset(preset: CheckedCodaPresetId): CheckedCodaPolicy {
  if (preset === 'singing_smooth') {
    return cloneCheckedCodaPolicy({
      applyOralStops: true,
      applyGlottalStop: true,
      includeNonCheckedStops: false,
      beforeConsonant: 'omit_all',
      consonantFilter: { ...DEFAULT_CHECKED_CODA_FILTER },
      beforeVowel: 'release',
      treatGlottalOnsetAsVowel: true,
      beforePause: 'keep',
    });
  }
  if (preset === 'omit_all') {
    return cloneCheckedCodaPolicy({
      applyOralStops: true,
      applyGlottalStop: true,
      includeNonCheckedStops: false,
      beforeConsonant: 'omit_all',
      consonantFilter: { ...DEFAULT_CHECKED_CODA_FILTER },
      beforeVowel: 'omit',
      treatGlottalOnsetAsVowel: true,
      beforePause: 'omit',
    });
  }
  return cloneCheckedCodaPolicy(DEFAULT_CHECKED_CODA_POLICY);
}

export function detectCheckedCodaPreset(policy?: Partial<CheckedCodaPolicy> | null): CheckedCodaPresetId | 'custom' {
  const norm = cloneCheckedCodaPolicy(policy);
  if (!isCheckedCodaPolicyActive(norm)) return 'default';
  if (
    norm.applyOralStops
    && norm.applyGlottalStop
    && !norm.includeNonCheckedStops
    && norm.beforeConsonant === 'omit_all'
    && norm.beforeVowel === 'release'
    && norm.treatGlottalOnsetAsVowel
    && norm.beforePause === 'keep'
  ) {
    return 'singing_smooth';
  }
  if (
    norm.applyOralStops
    && norm.applyGlottalStop
    && !norm.includeNonCheckedStops
    && norm.beforeConsonant === 'omit_all'
    && norm.beforeVowel === 'omit'
    && norm.beforePause === 'omit'
  ) {
    return 'omit_all';
  }
  return 'custom';
}

type PlaceGroup = 'labial' | 'coronal' | 'dorsal' | 'glottal' | 'other';

const ORAL_CHECKED_BASES = new Set(['p', 't', 'k', 'q']);
const GLIDES = new Set(['j', 'w', 'ɥ', 'ɰ', 'ʋ']);
const LABIAL_INITIALS = new Set(['p', 'b', 'm', 'ɱ', 'ɸ', 'β', 'f', 'v', 'ʋ', 'w', 'ʙ', 'ɓ']);
const CORONAL_INITIALS = new Set([
  't', 'd', 'ʈ', 'ɖ', 'ȶ', 'ȡ', 'n', 'ɳ', 'ȵ', 'r', 'ɾ', 'ɽ', 'l', 'ɭ', 'ɬ', 'ɮ',
  'θ', 'ð', 's', 'z', 'ʃ', 'ʒ', 'ʂ', 'ʐ', 'ɕ', 'ʑ', 'ɹ', 'ɻ', 'ɗ', 'ᶑ',
  'ʦ', 'ʣ', 'ʧ', 'ʤ', 'ʨ', 'ʥ', 'ꭧ', 'ꭦ',
]);
const DORSAL_INITIALS = new Set([
  'c', 'ɟ', 'k', 'ɡ', 'g', 'q', 'ɢ', 'ɲ', 'ŋ', 'ɴ', 'ç', 'ʝ', 'x', 'ɣ', 'χ', 'ʁ',
  'j', 'ɥ', 'ɰ', 'ʎ', 'ʟ', 'ʀ', 'ʄ', 'ɠ', 'ʛ',
]);
const GLOTTAL_INITIALS = new Set(['ʔ', 'h', 'ɦ', 'ħ', 'ʕ', 'ʜ', 'ʢ', 'ʡ']);

function codaPlaceGroup(codaBase: string): PlaceGroup {
  if (codaBase === 'p') return 'labial';
  if (codaBase === 't') return 'coronal';
  if (codaBase === 'k' || codaBase === 'q') return 'dorsal';
  if (codaBase === 'ʔ') return 'glottal';
  return 'other';
}

function consonantPlaceGroup(ipa: string): PlaceGroup {
  const traits = phoneTraits(ipa);
  const first = Array.from(traits.base)[0] ?? '';
  if (!first) return 'other';
  if (LABIAL_INITIALS.has(first)) return 'labial';
  if (CORONAL_INITIALS.has(first)) return 'coronal';
  if (DORSAL_INITIALS.has(first)) return 'dorsal';
  if (GLOTTAL_INITIALS.has(first)) return 'glottal';
  return 'other';
}

function classifyNextConsonant(ipa: string): 'obstruent' | 'fricative' | 'sonorant' {
  const traits = phoneTraits(ipa);
  if (traits.stop || traits.affricate) return 'obstruent';
  if (traits.fricative && !normalizedPhone(ipa).includes('\u031e')) return 'fricative';
  return 'sonorant';
}

function isVowelOrGlidePhone(ipa: string): boolean {
  const traits = phoneTraits(ipa);
  return traits.vowel || traits.nonSyllabic || GLIDES.has(traits.base);
}

function stripUnreleasedMark(ipa: string): string {
  return ipa.normalize('NFD').replace(/\u031A/gu, '').normalize('NFC');
}

function isGlottalOnsetBeforeVocalic(nextPhones: readonly string[]): boolean {
  if (nextPhones.length < 2) return false;
  const firstTraits = phoneTraits(nextPhones[0]);
  if (firstTraits.base !== 'ʔ' || firstTraits.vowel) return false;
  return isVowelOrGlidePhone(nextPhones[1]);
}

function isEligibleStopCodaRow(
  phones: readonly string[],
  row: { ipa?: string; language?: string; tone?: string },
  policy: CheckedCodaPolicy,
  readingStandard?: string,
  trackLanguage?: string,
): { eligible: boolean; codaKind?: 'oral' | 'glottal'; codaBase?: string } {
  if (phones.length < 2) return { eligible: false };
  // Ensure removing the final stop still leaves at least one vocalic/syllabic nucleus
  const hasPriorNucleus = phones.slice(0, -1).some((p) => {
    const t = phoneTraits(p);
    return (t.vowel && !t.nonSyllabic) || t.syllabic;
  });
  if (!hasPriorNucleus) return { eligible: false };

  const last = phones[phones.length - 1];
  const lastTraits = phoneTraits(last);
  if (!lastTraits.stop || lastTraits.affricate) return { eligible: false };

  const base = lastTraits.base;
  const isGlottal = base === 'ʔ';
  const isOral = ORAL_CHECKED_BASES.has(base);
  if (!isGlottal && !isOral) return { eligible: false };

  if (isOral && !policy.applyOralStops) return { eligible: false };
  if (isGlottal && !policy.applyGlottalStop) return { eligible: false };

  if (policy.includeNonCheckedStops) {
    return { eligible: true, codaKind: isGlottal ? 'glottal' : 'oral', codaBase: base };
  }

  // Respect Old Chinese rising-tone -ʔ exclusion
  const effectiveLang = row.language ?? trackLanguage;
  const isLtcStd = Boolean(readingStandard?.startsWith('builtin:ltc-') || readingStandard?.startsWith('custom:oc'));
  const isDialectStd = Boolean(
    readingStandard?.startsWith('builtin:yue')
    || readingStandard?.startsWith('builtin:sinitic-')
    || readingStandard?.startsWith('builtin:dialect-')
    || readingStandard?.startsWith('user:')
    || readingStandard?.startsWith('ext:'),
  );
  if (isGlottal && (effectiveLang === 'ltc' || isLtcStd) && isOldChineseLtcStd(readingStandard)) {
    return { eligible: false };
  }

  // Explicit unreleased diacritic `̚` is always treated as a checked stop coda
  if (lastTraits.unreleased) {
    return { eligible: true, codaKind: isGlottal ? 'glottal' : 'oral', codaBase: base };
  }

  const inlineTone = row.ipa && /[˥˦˧˨˩꜒꜓꜔꜕꜖⁰¹²³⁴⁵]/u.test(row.ipa) ? '1' : undefined;
  const siniticChecked = isSiniticCheckedSyllable({
    phones,
    effectiveTone: row.tone ?? inlineTone,
    language: effectiveLang === 'ltc' || isLtcStd ? 'ltc' : effectiveLang,
    isSiniticDialect: isDialectStd || effectiveLang === 'yue',
    activeLtcStd: readingStandard,
  });
  if (!siniticChecked) return { eligible: false };

  return { eligible: true, codaKind: isGlottal ? 'glottal' : 'oral', codaBase: base };
}

export interface CheckedCodaRowInput {
  phones: readonly string[];
  ipa?: string;
  language?: string;
  tone?: string;
  phraseEnd?: boolean;
  breath?: boolean;
  muted?: boolean;
  breakAfter: boolean;
}

export interface CheckedCodaSummary {
  totalChecked: number;
  omitted: number;
  released: number;
  kept: number;
  liaisonGlottalStripped: number;
}

export interface ResolvedTrackCheckedCodas {
  phonesByRow: string[][];
  codaReleaseByRow: Array<'released' | 'unreleased' | 'glottal' | undefined>;
  modifiedRowIndices: Set<number>;
  summary: CheckedCodaSummary;
}

/**
 * Non-destructively resolve checked-tone stop codas (-p̚/-t̚/-k̚/-q̚/-ʔ) across an arranger track
 * according to the following phonological environment (before consonant / before vowel / before pause).
 * Never mutates input rows or dictionary IPA; returns compiled per-row phoneme lists and summary counts.
 */
export function resolveTrackCheckedCodas(
  rows: readonly CheckedCodaRowInput[],
  rawPolicy?: Partial<CheckedCodaPolicy> | null,
  options?: { readingStandard?: string; trackLanguage?: string },
): ResolvedTrackCheckedCodas {
  const policy = cloneCheckedCodaPolicy(rawPolicy);
  const phonesByRow = rows.map((r) => [...r.phones]);
  const codaReleaseByRow: Array<'released' | 'unreleased' | 'glottal' | undefined> = rows.map(() => undefined);
  const modifiedRowIndices = new Set<number>();
  const summary: CheckedCodaSummary = {
    totalChecked: 0,
    omitted: 0,
    released: 0,
    kept: 0,
    liaisonGlottalStripped: 0,
  };

  const active = isCheckedCodaPolicyActive(policy);

  for (let i = 0; i < rows.length; i++) {
    const row = rows[i];
    if (row.breath || row.muted || !row.phones.length) continue;

    const check = isEligibleStopCodaRow(
      row.phones,
      row,
      policy,
      options?.readingStandard,
      options?.trackLanguage,
    );
    if (!check.eligible || !check.codaBase) continue;

    summary.totalChecked += 1;
    if (!active) {
      summary.kept += 1;
      continue;
    }

    const nextRow = i + 1 < rows.length ? rows[i + 1] : undefined;
    const isPause =
      row.breakAfter
      || Boolean(row.phraseEnd)
      || !nextRow
      || Boolean(nextRow.breath)
      || Boolean(nextRow.muted)
      || nextRow.phones.length === 0;

    let action: CheckedCodaAction = 'keep';
    let stripNextGlottal = false;

    if (isPause) {
      action = policy.beforePause;
    } else {
      const nextPhones = nextRow.phones;
      const nextFirst = nextPhones[0];
      const nextFirstTraits = phoneTraits(nextFirst);
      const isBareVowel = nextFirstTraits.vowel && !nextFirstTraits.stop && !nextFirstTraits.fricative;
      const isGlottalVowel = policy.treatGlottalOnsetAsVowel && isGlottalOnsetBeforeVocalic(nextPhones);

      if (isBareVowel || isGlottalVowel) {
        action = policy.beforeVowel;
        if (action === 'release' && isGlottalVowel) {
          stripNextGlottal = true;
        }
      } else {
        // Immediately followed by a consonant
        if (policy.beforeConsonant === 'omit_all') {
          action = 'omit';
        } else if (policy.beforeConsonant === 'omit_selected') {
          const cf = policy.consonantFilter;
          const anyClassSelected = cf.obstruents || cf.fricatives || cf.sonorants;
          const cls = classifyNextConsonant(nextFirst);
          const classMatch = !anyClassSelected
            || (cls === 'obstruent' && cf.obstruents)
            || (cls === 'fricative' && cf.fricatives)
            || (cls === 'sonorant' && cf.sonorants);
          const codaPlace = codaPlaceGroup(check.codaBase);
          const nextPlace = consonantPlaceGroup(nextFirst);
          const isHomorganic = codaPlace !== 'other' && codaPlace === nextPlace;
          const placeMatch = cf.homorganicOnly
            ? isHomorganic
            : cf.keepHomorganic
              ? !isHomorganic
              : true;
          if ((anyClassSelected || cf.homorganicOnly || cf.keepHomorganic) && classMatch && placeMatch) {
            action = 'omit';
          }
        }
      }
    }

    if (action === 'omit') {
      phonesByRow[i] = phonesByRow[i].slice(0, -1);
      modifiedRowIndices.add(i);
      summary.omitted += 1;
    } else if (action === 'release') {
      const lastIdx = phonesByRow[i].length - 1;
      const releasedPhone = stripUnreleasedMark(phonesByRow[i][lastIdx]);
      if (releasedPhone !== phonesByRow[i][lastIdx]) {
        phonesByRow[i][lastIdx] = releasedPhone;
      }
      codaReleaseByRow[i] = 'released';
      modifiedRowIndices.add(i);
      summary.released += 1;
      if (stripNextGlottal && i + 1 < phonesByRow.length && phonesByRow[i + 1].length >= 2) {
        phonesByRow[i + 1] = phonesByRow[i + 1].slice(1);
        modifiedRowIndices.add(i + 1);
        summary.liaisonGlottalStripped += 1;
      }
    } else {
      summary.kept += 1;
    }
  }

  return {
    phonesByRow,
    codaReleaseByRow,
    modifiedRowIndices,
    summary,
  };
}
