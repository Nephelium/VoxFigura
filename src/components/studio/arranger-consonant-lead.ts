import type { SegmentAnchor } from '@vocalcut/core';
import { findSyllableNucleusIndex } from '@/components/research/research-utils';
import { normalizedPhone, phoneTraits } from '@/data/ipa-segments';

export type ConsonantLeadPresetId =
  | 'off'
  | 'voiceless'
  | 'voiceless_voiced_stops'
  | 'all_consonants';

export type ConsonantLeadClass =
  | 'voicelessStops'
  | 'voicelessFricatives'
  | 'voicedStops'
  | 'voicedAffricates'
  | 'voicedFricatives'
  | 'voicedSonorants'
  | 'medials';

export interface ConsonantLeadPolicy {
  /** Voiceless stops & affricates (p/t/k/ts/tɕ/tʂ/ʔ, aspirated or unaspirated, plus standalone aspiration). */
  voicelessStops: boolean;
  /** Voiceless fricatives & voiceless sonorants (f/s/ɕ/ʂ/x/h/ɬ/m̥/n̥/l̥...). */
  voicelessFricatives: boolean;
  /** Voiced stops & implosives (b/d/ɡ/ɢ/ɓ/ɗ...). */
  voicedStops: boolean;
  /** Voiced affricates (dz/dʑ/dʐ/dʒ/b̪v/d̪ð...). */
  voicedAffricates: boolean;
  /** Voiced fricatives (v/z/ʑ/ʐ/ʒ/ɣ/ɦ/ʁ...). */
  voicedFricatives: boolean;
  /** Voiced nasals, liquids, trills, taps & non-medial approximants (m/n/ŋ/l/r/ɾ/ɹ/ɻ...). */
  voicedSonorants: boolean;
  /** Onset glides & high-vowel medials (j/w/ɥ/ɰ/ʋ and onset vowels i/u/y/ɪ/ʏ/ʊ). */
  medials: boolean;
}

export const CONSONANT_LEAD_OFF_POLICY: Readonly<ConsonantLeadPolicy> = {
  voicelessStops: false,
  voicelessFricatives: false,
  voicedStops: false,
  voicedAffricates: false,
  voicedFricatives: false,
  voicedSonorants: false,
  medials: false,
};

export const DEFAULT_CONSONANT_LEAD_POLICY: Readonly<ConsonantLeadPolicy> = {
  voicelessStops: true,
  voicelessFricatives: true,
  voicedStops: false,
  voicedAffricates: false,
  voicedFricatives: false,
  voicedSonorants: false,
  medials: false,
};

export function cloneConsonantLeadPolicy(policy?: Partial<ConsonantLeadPolicy> | null): ConsonantLeadPolicy {
  if (!policy) return { ...DEFAULT_CONSONANT_LEAD_POLICY };
  return {
    voicelessStops: Boolean(policy.voicelessStops),
    voicelessFricatives: Boolean(policy.voicelessFricatives),
    voicedStops: Boolean(policy.voicedStops),
    voicedAffricates: Boolean(policy.voicedAffricates),
    voicedFricatives: Boolean(policy.voicedFricatives),
    voicedSonorants: Boolean(policy.voicedSonorants),
    medials: Boolean(policy.medials),
  };
}

export function resolveConsonantLeadPolicy(
  leadEnabled: boolean,
  policy?: Partial<ConsonantLeadPolicy> | null,
): ConsonantLeadPolicy {
  if (!leadEnabled) return { ...CONSONANT_LEAD_OFF_POLICY };
  if (!policy) return { ...DEFAULT_CONSONANT_LEAD_POLICY };
  return cloneConsonantLeadPolicy(policy);
}

export function isConsonantLeadPolicyEnabled(policy?: Partial<ConsonantLeadPolicy> | null): boolean {
  if (!policy) return true;
  return Boolean(
    policy.voicelessStops
    || policy.voicelessFricatives
    || policy.voicedStops
    || policy.voicedAffricates
    || policy.voicedFricatives
    || policy.voicedSonorants
    || policy.medials,
  );
}

export function consonantLeadPolicyForPreset(preset: ConsonantLeadPresetId): ConsonantLeadPolicy {
  if (preset === 'off') return { ...CONSONANT_LEAD_OFF_POLICY };
  if (preset === 'voiceless_voiced_stops') {
    return {
      voicelessStops: true,
      voicelessFricatives: true,
      voicedStops: true,
      voicedAffricates: true,
      voicedFricatives: false,
      voicedSonorants: false,
      medials: false,
    };
  }
  if (preset === 'all_consonants') {
    return {
      voicelessStops: true,
      voicelessFricatives: true,
      voicedStops: true,
      voicedAffricates: true,
      voicedFricatives: true,
      voicedSonorants: true,
      medials: false,
    };
  }
  return { ...DEFAULT_CONSONANT_LEAD_POLICY };
}

export function detectConsonantLeadPreset(policy?: Partial<ConsonantLeadPolicy> | null): ConsonantLeadPresetId | 'custom' {
  const norm = cloneConsonantLeadPolicy(policy);
  if (!isConsonantLeadPolicyEnabled(norm)) return 'off';
  if (
    norm.voicelessStops
    && norm.voicelessFricatives
    && !norm.voicedStops
    && !norm.voicedAffricates
    && !norm.voicedFricatives
    && !norm.voicedSonorants
    && !norm.medials
  ) {
    return 'voiceless';
  }
  if (
    norm.voicelessStops
    && norm.voicelessFricatives
    && norm.voicedStops
    && norm.voicedAffricates
    && !norm.voicedFricatives
    && !norm.voicedSonorants
    && !norm.medials
  ) {
    return 'voiceless_voiced_stops';
  }
  if (
    norm.voicelessStops
    && norm.voicelessFricatives
    && norm.voicedStops
    && norm.voicedAffricates
    && norm.voicedFricatives
    && norm.voicedSonorants
    && !norm.medials
  ) {
    return 'all_consonants';
  }
  return 'custom';
}

const LEAD_GLIDES = new Set(['j', 'w', 'ɥ', 'ɰ', 'ʋ']);
const LEAD_CLICKS = new Set(['ʘ', 'ǀ', 'ǃ', 'ǂ', 'ǁ']);

/**
 * Classify a syllable onset segment into a configurable pre-beat category.
 * Returns `null` for non-onset segments, silence placeholders, or empty IPA.
 */
export function classifyOnsetPreBeatClass(
  phone: Pick<SegmentAnchor, 'ipa' | 'role' | 'voiced'>,
): ConsonantLeadClass | null {
  if (phone.role !== 'onset' && phone.role !== 'aspiration') return null;
  const ipa = phone.ipa.trim();
  if (!ipa || ipa === 'sil' || ipa === 'sp' || ipa === 'pau') return null;
  const traits = phoneTraits(ipa);
  if (!traits.base) {
    return phone.role === 'aspiration' && !phone.voiced ? 'voicelessStops' : null;
  }

  // Strictly voiceless segments preserve exact parity with legacy voiceless-only pre-beat.
  if (!phone.voiced && !traits.voiced) {
    const first = Array.from(traits.base)[0] ?? '';
    if (phone.role === 'aspiration' || traits.stop || traits.affricate || LEAD_CLICKS.has(first)) {
      return 'voicelessStops';
    }
    return 'voicelessFricatives';
  }

  // Voiced onset segments: distinguish medials/glides, voiced affricates, voiced stops,
  // voiced fricatives, and voiced sonorants (nasals, liquids, trills, taps, approximants).
  if (
    traits.nonSyllabic
    || LEAD_GLIDES.has(traits.base)
    || (phone.role === 'onset' && traits.vowel)
  ) {
    return 'medials';
  }
  if (traits.affricate) return 'voicedAffricates';
  if (traits.stop) return 'voicedStops';
  if (traits.fricative && !normalizedPhone(ipa).includes('\u031e')) return 'voicedFricatives';
  return 'voicedSonorants';
}

export function matchesConsonantLeadPolicy(
  phone: Pick<SegmentAnchor, 'ipa' | 'role' | 'voiced'>,
  policy: Readonly<ConsonantLeadPolicy>,
): boolean {
  const cls = classifyOnsetPreBeatClass(phone);
  return cls !== null && Boolean(policy[cls]);
}

export interface TrackConsonantLeadSummary {
  totalWithOnset: number;
  preBeatSyllables: number;
  onBeatSyllables: number;
  preBeatSegments: number;
}

export function summarizeTrackConsonantLead(
  rows: readonly { phones: readonly string[]; breath?: boolean; muted?: boolean }[],
  policy: Readonly<ConsonantLeadPolicy>,
): TrackConsonantLeadSummary {
  let totalWithOnset = 0;
  let preBeatSyllables = 0;
  let onBeatSyllables = 0;
  let preBeatSegments = 0;
  const enabled = isConsonantLeadPolicyEnabled(policy);

  for (const row of rows) {
    if (row.breath || row.muted || !row.phones.length) continue;
    const nucIdx = findSyllableNucleusIndex(row.phones);
    if (nucIdx <= 0) continue;
    totalWithOnset++;
    if (!enabled) {
      onBeatSyllables++;
      continue;
    }
    let count = 0;
    while (count < nucIdx) {
      const ipa = row.phones[count];
      const voiced = phoneTraits(ipa).voiced;
      if (!matchesConsonantLeadPolicy({ ipa, role: 'onset', voiced }, policy)) break;
      count++;
    }
    if (count > 0) {
      preBeatSyllables++;
      preBeatSegments += count;
    } else {
      onBeatSyllables++;
    }
  }

  return {
    totalWithOnset,
    preBeatSyllables,
    onBeatSyllables,
    preBeatSegments,
  };
}
