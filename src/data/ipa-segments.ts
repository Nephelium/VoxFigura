import {
  SAMPLE_RATE_HZ,
  hzToSt,
  msToSamples,
  stToHz,
  type ArticulatorGroup,
  type LandmarkRole,
  type MannerClass,
  type QtaTargetSpan,
} from '@vocalcut/core';

/** Unicode spelling is preserved on the annotation. Normalization is only for lookup. */
const IPA_MODIFIER_CLASS = '\\p{M}ʰʱʷꟹᵝʲˠˤʶˀˁᵚᶤ˞ʼⁿˡːˑ˘˔˕˖˗˓˒ᶿᵡᵠᵞᵟᵊᶣᶹ';
const suffix = new RegExp(`[${IPA_MODIFIER_CLASS}]`, 'u');
const boundary = /[\s.,;·|‖#‿ꜛꜜ↑↓↗↘ˈˌ/\[\]()˥˦˧˨˩꜒꜓꜔꜕꜖⁰¹²³⁴⁵⁶⁷⁸⁹⁻0-9]/u;
const ties = new Set(['͡', '͜']);
const DOTTED_CIRCLE = '\u25cc';
const referenceAffricates = [
  'pɸ', 'bβ', 'p̪f', 'b̪v', 'p͆f͆', 'b͆v͆', 't̼θ̼', 'd̼ð̼',
  't̪s̪', 'd̪z̪', 't̪θ', 'd̪ð', 't̠s̠', 'd̠z̠', 't͇s͇', 'cç', 'ɟʝ',
  'kx', 'ɡɣ', 'qχ', 'ɢʁ', 'ʡħ', 'ʡʕ', 'tɬ', 'dɮ',
];
const affricatePairs = new Set([
  'tɕ', 'tʂ', 'ts', 'tʃ', 'dʑ', 'dʐ', 'dʒ', 'dz', 'ʈʂ', 'ɖʐ', 'ȶɕ', 'ȡʑ',
  ...referenceAffricates,
].map(recordedConsonantKey));
const trialReferenceConsonants = new Set([
  'q', 'pɸ', 'p̪f', 't̪θ', 'cç', 'kx', 'qχ', 'tɬ',
  'pɸʰ', 'p̪fʰ', 't̪θʰ', 'cçʰ', 'kxʰ', 'qχʰ',
  'ɬ', 'ʎ',
].map(recordedConsonantKey));

/**
 * Strip IPA chart dotted-circle placeholders (`◌`, U+25CC) that precede diacritic marks
 * right after a phonetic base (e.g. `a◌̹` -> `a̹`, `t◌ʷ` -> `tʷ`).
 */
export function stripDottedCirclePlaceholders(raw: string): string {
  return raw.replace(
    new RegExp(`(?<=[^\\s.·|‖#‿ꜛꜜ↑↓↗↘ˈˌ/\\[\\]()\\u207B\\u25cc])\\u25cc(?=[${IPA_MODIFIER_CLASS}])`, 'gu'),
    '',
  );
}

export function recordedConsonantKey(ipa: string): string {
  return ipa
    .replaceAll(DOTTED_CIRCLE, '')
    .normalize('NFD')
    .replace(/[͜͡]/gu, '')
    .replaceAll('g', 'ɡ')
    .replaceAll('̊', '̥');
}

export function usesTrialReferenceTrajectory(ipa: string): boolean {
  return trialReferenceConsonants.has(recordedConsonantKey(ipa));
}

function collectSuffixes(glyphs: readonly string[], start: number): { text: string; next: number } {
  let index = start;
  let text = '';
  while (index < glyphs.length) {
    const ch = glyphs[index];
    if (suffix.test(ch)) {
      index++;
      text += ch;
      if (
        ties.has(ch) &&
        index < glyphs.length &&
        !boundary.test(glyphs[index]) &&
        !suffix.test(glyphs[index]) &&
        glyphs[index] !== DOTTED_CIRCLE
      ) {
        text += glyphs[index++];
      }
      continue;
    }
    if (ch === DOTTED_CIRCLE && index + 1 < glyphs.length && suffix.test(glyphs[index + 1])) {
      index++;
      continue;
    }
    break;
  }
  return { text, next: index };
}

function untiedAffricateEnd(first: string, glyphs: readonly string[], index: number): { text: string; next: number } | null {
  if ([...first].some(sign => ties.has(sign))) return null;
  const second = glyphs[index];
  if (!second || boundary.test(second) || suffix.test(second) || second === DOTTED_CIRCLE) return null;
  let end = index + 1;
  const parts: string[] = [second];
  while (end < glyphs.length) {
    const ch = glyphs[end];
    if (suffix.test(ch)) {
      // A following tie bar belongs to a separately annotated segment.
      if (ties.has(ch)) return null;
      parts.push(ch);
      end++;
      continue;
    }
    if (ch === DOTTED_CIRCLE && end + 1 < glyphs.length && suffix.test(glyphs[end + 1])) {
      if (ties.has(glyphs[end + 1])) return null;
      end++;
      continue;
    }
    break;
  }
  for (let candidate = parts.length; candidate > 0; candidate--) {
    const pair = first + parts.slice(0, candidate).join('');
    if (affricatePairs.has(recordedConsonantKey(pair))) {
      return { text: parts.join(''), next: end };
    }
  }
  return null;
}

function hasNonSyllabicGlideAt(glyphs: readonly string[], vowelIndex: number): boolean {
  let k = vowelIndex + 1;
  while (k < glyphs.length) {
    const ch = glyphs[k];
    if (ch === DOTTED_CIRCLE && k + 1 < glyphs.length && suffix.test(glyphs[k + 1])) {
      k++;
      continue;
    }
    if (!suffix.test(ch)) break;
    if (ch === '\u032F' || ch === '\u0311') return true;
    k++;
  }
  return false;
}

export function splitPhoneNotation(raw: string): string[] {
  // Strip parenthesized tone sandhi annotations like `(˦˥˦꜓꜓)` before segmenting phones
  const withoutToneParen = raw.trim().replace(/\([˥˦˧˨˩꜒꜓꜔꜕꜖⁰¹²³⁴⁵⁶⁷⁸⁹\s]+\)/gu, '');
  const glyphs = Array.from(withoutToneParen);
  const out: string[] = [];
  let index = 0;
  let hadBoundary = true;
  while (index < glyphs.length) {
    let segment = glyphs[index++];
    if (boundary.test(segment)) {
      hadBoundary = true;
      continue;
    }
    // Strip dotted-circle placeholder `◌` (U+25CC): attach its diacritic suffixes to the preceding
    // segment when contiguous, and never emit a phantom vowel segment when orphaned.
    if (segment === DOTTED_CIRCLE) {
      const collected = collectSuffixes(glyphs, index);
      index = collected.next;
      if (collected.text && !hadBoundary && out.length > 0) {
        out[out.length - 1] += collected.text;
      }
      continue;
    }
    // Ignore orphaned standalone combining/modifier marks with no preceding base segment.
    if (suffix.test(segment)) {
      const collected = collectSuffixes(glyphs, index);
      index = collected.next;
      continue;
    }
    const attached = collectSuffixes(glyphs, index);
    segment += attached.text;
    index = attached.next;

    const affricate = untiedAffricateEnd(segment, glyphs, index);
    if (affricate) {
      segment += affricate.text;
      index = affricate.next;
    }
    // Preserve diphthongs marked explicitly with a non-syllabic glide diacritic (e.g. aɪ̯).
    while (
      vowels.includes(segment[0] ?? '') &&
      index < glyphs.length &&
      vowels.includes(glyphs[index]) &&
      hasNonSyllabicGlideAt(glyphs, index)
    ) {
      segment += glyphs[index++];
      const glideSuffix = collectSuffixes(glyphs, index);
      segment += glideSuffix.text;
      index = glideSuffix.next;
    }
    out.push(segment);
    hadBoundary = false;
  }
  return out;
}

const equivalents: Record<string, string> = {
  'ɚ': 'ə˞',
  'ɝ': 'ɜ˞',
  'ɫ': 'l̴',
  '̊': '̥',
  '˚': '̥',
  'ˬ': '̬',
  '̍': '̩',
  '̑': '̯',
  '˔': '̝',
  '˕': '̞',
  '˖': '̟',
  '˗': '̠',
  '˓': '̹',
  '˒': '̜',
  '͗': '̹',
  '͑': '̜',
  '˘': '\u0306',
};

/**
 * Split a merged diphthong/triphthong token (e.g. `a̠ɪ̯`, `ɑ̟ʊ̯`, `uɘ̹̑ɪ̯`, `e̞ɛ̠̑`) into its
 * constituent vowel+diacritic targets for duration estimation and dynamic M33 synthesis.
 * Non-diphthong tokens return `[raw]`.
 */
export function splitDiphthongParts(raw: string): string[] {
  const clean = stripDottedCirclePlaceholders(raw).trim();
  if (!clean) return [raw];
  const glyphs = Array.from(clean);
  const parts: string[] = [];
  let idx = 0;
  while (idx < glyphs.length) {
    const ch = glyphs[idx];
    if (boundary.test(ch) || ch === DOTTED_CIRCLE || suffix.test(ch)) {
      idx++;
      continue;
    }
    const attached = collectSuffixes(glyphs, idx + 1);
    parts.push(ch + attached.text);
    idx = attached.next;
  }
  if (parts.length >= 2 && parts.every((part) => vowels.includes(Array.from(part)[0] ?? ''))) {
    return parts;
  }
  return [raw];
}

export function normalizedPhone(raw: string): string {
  const preNormalized = raw
    .replaceAll(DOTTED_CIRCLE, '')
    .normalize('NFD')
    .replaceAll('ç', 'ç')
    .replace(/z[\u0329\u030d]/gu, 'ɿ')
    .replace(/ʐ[\u0329\u030d]/gu, 'ʅ')
    .replace(/([mnŋ])\u030d/gu, '$1\u0329');
  return Array.from(
    preNormalized,
    (glyph) => equivalents[glyph] ?? glyph,
  ).join('');
}

const vowels = 'aeiouyɑɒɔəɛɤɪʊʌæɐøœɨʉɯɶɞɘɵɜɚɝɩʏɿʅʮʯᴀᴇ';
const stops = new Set(Array.from('pbtdʈɖȶȡcɟkɡgqɢʡʔɓɗʄɠʛ'));
const voiceless = new Set(Array.from('ptʈȶckqʡʔɸfθsʃʂɕçxχħʜhɬʍɧ'));
const nasals = 'mɱnɳȵɲŋɴ';
const sonorants = new Set(Array.from(nasals + 'lɭʎʟɹɻjɰwʋrʀʙ'));
const fricatives = 'ɸβfvθðszʃʒʂʐɕʑçʝxɣχʁħʕʜʢhɦɬɮʍɧ';

export type PhoneReleaseMode = 'oral' | 'unreleased' | 'nasal' | 'lateral';

export function phoneTraits(raw: string) {
  const text = normalizedPhone(raw);
  const base = text.replace(new RegExp(`[${IPA_MODIFIER_CLASS}\\u25cc]`, 'gu'), '');
  const first = Array.from(base)[0] ?? '';
  let lengthScale = 1.0;
  if (raw.includes('ː')) lengthScale *= 1.65;
  if (raw.includes('ˑ')) lengthScale *= 1.30;
  if (text.includes('\u0306') || raw.includes('˘')) lengthScale *= 0.65;

  const hasVoicelessMark = text.includes('̥');
  const hasVoicedMark = text.includes('̬');
  const baseVoiced = !!first && !voiceless.has(first);
  const voiced =
    hasVoicelessMark && !hasVoicedMark
      ? false
      : hasVoicedMark && !hasVoicelessMark && first !== 'ʔ'
        ? true
        : baseVoiced;

  const hasBreathy = text.includes('\u0324');
  const hasCreaky = text.includes('\u0330');
  const breathy = hasBreathy && !hasCreaky;
  const creaky = hasCreaky && !hasBreathy;

  const baseChars = Array.from(base);
  const vowelBaseCount = baseChars.filter((ch) => vowels.includes(ch)).length;
  const isMultiVowelDiphthong = vowelBaseCount >= 2 && vowels.includes(first);
  const hasSyllabic = text.includes('\u0329');
  let hasNonSyllabic = text.includes('\u032F');
  if (isMultiVowelDiphthong && hasNonSyllabic) {
    const dipParts = splitDiphthongParts(raw);
    hasNonSyllabic = dipParts.length >= 2 && dipParts.every((part) => part.normalize('NFD').includes('\u032F'));
  }
  const syllabic = hasSyllabic && !hasNonSyllabic;
  const nonSyllabic = hasNonSyllabic && !hasSyllabic;

  const unreleased = text.includes('\u031A') || raw.includes('̚');
  const nasalRelease = text.includes('ⁿ');
  const lateralRelease = text.includes('ˡ');
  const releaseMode: PhoneReleaseMode = unreleased
    ? 'unreleased'
    : nasalRelease && !lateralRelease
      ? 'nasal'
      : lateralRelease && !nasalRelease
        ? 'lateral'
        : 'oral';

  return {
    base,
    vowel: !!first && vowels.includes(first),
    stop: stops.has(first),
    affricate: stops.has(first) && fricatives.includes(Array.from(base)[1] ?? '\0'),
    fricative: !!first && fricatives.includes(first),
    nasal: !!first && nasals.includes(first),
    sonorant: sonorants.has(first),
    voiced,
    aspirated: /[ʰʱ]/u.test(raw),
    breathy,
    creaky,
    nasalized: text.includes('\u0303'),
    syllabic,
    nonSyllabic,
    unreleased,
    nasalRelease,
    lateralRelease,
    releaseMode,
    lengthScale,
  };
}

const labialBases = new Set(Array.from('pbmɓɸβfvʋwʍʙ'));
const coronalBases = new Set(Array.from('tdʈɖȶȡɗnɳȵθðszʃʒʂʐɕʑlɭɬɮɹɻr'));
const dorsalBases = new Set(Array.from('cɟʄɲçʝjʎ'));
const velarBases = new Set(Array.from('kɡgqɢɠʛŋɴxɣχʁɰʟʀ'));
const glottalBases = new Set(Array.from('ʡʔħʕʜʢhɦ'));
const lateralBases = new Set(Array.from('lɭʎʟ'));
const approximantBases = new Set(['ʋ', 'ɹ', 'ɻ', 'j', 'ɰ', 'w', 'ɥ', ...lateralBases]);

/** True when a label contains only vowels or approximants, including lateral approximants. */
export function isVowelOrApproximant(label: string): boolean {
  const phones = splitPhoneNotation(label);
  return phones.length > 0 && phones.every((phone) => {
    const traits = phoneTraits(phone);
    return traits.vowel || approximantBases.has(traits.base)
      || (traits.fricative && normalizedPhone(phone).includes('\u031e'));
  });
}

/**
 * Derive true phonetic manner, primary articulator, and continuum landmark role
 * from an IPA phone symbol (preventing obstruents like [s] or [t̚] from being
 * mislabeled as `vowel` / `nucleus` in continuum manifests).
 */
export function classifyContinuumPhone(raw: string): {
  role: LandmarkRole;
  manner: MannerClass;
  articulator: ArticulatorGroup;
} {
  const traits = phoneTraits(raw);
  const first = Array.from(traits.base)[0] ?? '';
  if (!first || traits.vowel) {
    return { role: 'nucleus', manner: 'vowel', articulator: 'vowel' };
  }
  const articulator: ArticulatorGroup = labialBases.has(first)
    ? 'labial'
    : coronalBases.has(first)
      ? 'coronal'
      : dorsalBases.has(first)
        ? 'dorsal'
        : velarBases.has(first)
          ? 'velar'
          : glottalBases.has(first)
            ? 'glottal'
            : 'coronal';
  if (traits.affricate) {
    return { role: 'release', manner: 'affricate', articulator };
  }
  if (traits.stop) {
    return { role: traits.unreleased ? 'closure_onset' : 'release', manner: 'stop', articulator };
  }
  if (traits.fricative) {
    return { role: 'frication_end_voicing_onset', manner: 'fricative', articulator };
  }
  if (traits.nasal) {
    return { role: traits.syllabic ? 'nucleus' : 'closure_onset', manner: 'nasal', articulator };
  }
  if (lateralBases.has(first)) {
    return { role: traits.syllabic ? 'nucleus' : 'medial', manner: 'lateral', articulator };
  }
  return { role: traits.syllabic ? 'nucleus' : 'medial', manner: 'approximant', articulator };
}

const OPPOSITE_DIACRITIC_PAIRS: readonly (readonly [readonly string[], readonly string[]])[] = [
  [['\u031f', '˖'], ['\u0320', '˗']],
  [['\u031d', '˔'], ['\u031e', '˕']],
  [['\u0339', '\u0357', '˓'], ['\u031c', '\u0351', '˒']],
  [['\u0318'], ['\u0319']],
  [['\u033a'], ['\u033b']],
  [['\u0325', '\u030a'], ['\u032c']],
  [['\u0329', '\u030d'], ['\u032f', '\u0311']],
  [['\u0324'], ['\u0330']],
  [['\u031a'], ['ʰ', 'ʱ', 'ⁿ', 'ˡ']],
  [['ⁿ'], ['ˡ']],
];

/**
 * Combine an IPA diacritic mark onto an existing phoneme symbol:
 * strips dotted-circle placeholders (`◌`), removes directly conflicting opposite marks,
 * avoids duplicates, and preserves all other marks on the base phoneme.
 */
export function combineIpaDiacritic(baseIpa: string, markRaw: string): string {
  const cleanMark = markRaw.replaceAll(DOTTED_CIRCLE, '').trim();
  const cleanBase = stripDottedCirclePlaceholders(baseIpa).replaceAll(DOTTED_CIRCLE, '').trim();
  if (!cleanBase) return cleanMark;
  if (!cleanMark) return cleanBase;

  const markGlyphs = Array.from(cleanMark.normalize('NFD'));
  let glyphs = Array.from(cleanBase.normalize('NFD').replaceAll('ç', 'ç'));

  for (const mark of markGlyphs) {
    const canonMark = equivalents[mark] ?? mark;
    const toRemove = new Set<string>();
    for (const [sideA, sideB] of OPPOSITE_DIACRITIC_PAIRS) {
      if (sideA.includes(mark) || sideA.includes(canonMark)) {
        for (const opp of sideB) toRemove.add(opp);
      } else if (sideB.includes(mark) || sideB.includes(canonMark)) {
        for (const opp of sideA) toRemove.add(opp);
      }
    }
    if (toRemove.size > 0) {
      glyphs = glyphs.filter((g) => !toRemove.has(g) && !toRemove.has(equivalents[g] ?? g));
    }
    const alreadyPresent = glyphs.some((g) => g === mark || (equivalents[g] ?? g) === canonMark);
    if (!alreadyPresent) {
      glyphs.push(mark);
    }
  }
  return glyphs.join('').normalize('NFC');
}

/** Nasal devoicing changes the glottal gesture. Keep the oral/velic targets of the same nasal. */
export function nasalPoseIpa(ipa: string): string {
  if (!nasals.includes(ipa[0] ?? '\0')) return ipa;
  return ipa.replace(/[̥̊]/gu, '');
}

const VOICELESS_TO_VOICED: Readonly<Record<string, string>> = {
  p: 'b', t: 'd', ʈ: 'ɖ', ȶ: 'ȡ', c: 'ɟ', k: 'ɡ', q: 'ɢ',
  ɸ: 'β', f: 'v', θ: 'ð', s: 'z', ʃ: 'ʒ', ʂ: 'ʐ', ɕ: 'ʑ',
  ç: 'ʝ', x: 'ɣ', χ: 'ʁ', ħ: 'ʕ', ʜ: 'ʢ', h: 'ɦ', ɬ: 'ɮ', ʍ: 'w',
};

const VOICED_TO_VOICELESS: Readonly<Record<string, string>> = {
  ...Object.fromEntries(Object.entries(VOICELESS_TO_VOICED).map(([k, v]) => [v, k])),
  g: 'k',
};

/**
 * Resolve IPA voicing (`◌̬`) on voiceless consonants to their voiced counterpart (e.g. `t̬` -> `d`)
 * and devoicing (`◌̥`/`◌̊`) on voiced obstruents to their voiceless counterpart (e.g. `d̥` -> `t`).
 * Invalid combinations (`◌̬` on voiced/vowel/ʔ, `◌̥` on voiceless consonant) strip the ineffective mark;
 * devoiced sonorants/vowels (`m̥`, `ŋ̊`, `l̥`, `r̥`, `i̥`) are preserved for glottal devoicing rules.
 */
export function resolveVoicingCounterpart(raw: string): string {
  const text = normalizedPhone(raw);
  const hasVoiceless = text.includes('\u0325');
  const hasVoiced = text.includes('\u032c');
  if (hasVoiceless === hasVoiced) return raw;

  const baseChars = Array.from(text.replace(new RegExp(`[${IPA_MODIFIER_CLASS}͜͡ˈˌ\\u25cc]`, 'gu'), ''));
  if (!baseChars.length) return raw;

  if (hasVoiced) {
    if (
      baseChars.every((ch) => ch !== 'ʔ' && voiceless.has(ch)) &&
      baseChars.some((ch) => Object.hasOwn(VOICELESS_TO_VOICED, ch))
    ) {
      return Array.from(text, (ch) => (ch === '\u032c' ? '' : (VOICELESS_TO_VOICED[ch] ?? ch))).join('').normalize('NFC');
    }
    return text.replace(/\u032c/gu, '').normalize('NFC');
  }

  if (baseChars.every((ch) => Object.hasOwn(VOICED_TO_VOICELESS, ch))) {
    return Array.from(text, (ch) => (ch === '\u0325' ? '' : (VOICED_TO_VOICELESS[ch] ?? ch))).join('').normalize('NFC');
  }
  if (baseChars.every((ch) => voiceless.has(ch))) {
    return text.replace(/\u0325/gu, '').normalize('NFC');
  }
  return raw;
}

/** Canonical symbol used for pose and synthesis lookup while keeping written annotation spelling intact. */
export function poseLookupIpa(ipa: string): string {
  return nasalPoseIpa(resolveVoicingCounterpart(ipa));
}

const toneSigns: Record<string, string> = {
  '̋': '5',
  '́': '4',
  '̄': '3',
  '̀': '2',
  '̏': '1',
  '̌': '15',
  '̂': '51',
  '᷄': '35',
  '᷅': '13',
  '᷈': '342',
};

export function stripIpaToneDiacritics(raw: string): string {
  return [...raw.normalize('NFD')].filter(mark => !Object.hasOwn(toneSigns, mark)).join('');
}

function parseChaoOrSuperscriptDigits(seq: string): {
  citation: string;
  sandhi: string;
  neutralOnly: boolean;
} {
  let citation = '';
  let sandhi = '';
  let neutralCount = 0;
  let nonNeutralCitCount = 0;
  for (const ch of seq) {
    const cIdx = '˩˨˧˦˥'.indexOf(ch);
    if (cIdx >= 0) {
      citation += String(cIdx + 1);
      nonNeutralCitCount++;
      continue;
    }
    const supIdx = '¹²³⁴⁵'.indexOf(ch);
    if (supIdx >= 0) {
      citation += String(supIdx + 1);
      nonNeutralCitCount++;
      continue;
    }
    if (ch === '⁰') {
      citation += '3';
      neutralCount++;
      continue;
    }
    const leftIdx = '꜖꜕꜔꜓꜒'.indexOf(ch);
    if (leftIdx >= 0) {
      sandhi += String(leftIdx + 1);
    }
  }
  return {
    citation,
    sandhi,
    neutralOnly: neutralCount > 0 && nonNeutralCitCount === 0 && sandhi.length === 0,
  };
}

export interface ParsedIpaSuprasegmentals {
  /** Primary (`1`), secondary (`2`), or unstressed (`0`) */
  stress: 0 | 1 | 2;
  /** Upstep/downstep cumulative semitone offset (`ꜛ` +1.5 st, `ꜜ` -1.5 st) */
  stepOffsetSt: number;
  /** Liaison tie `‿` removing inter-syllable gap */
  linkedAfter: boolean;
  /** Citation tone digits (e.g. "33", "45") */
  citationTone?: string;
  /** Sandhi / surface tone digits (e.g. "44" from `mi˧˧(˦˥˦꜓꜓)` or "3" from `ɓᴀk̚˥꜔`) */
  sandhiTone?: string;
  /** Effective tone digits driving pitch synthesis (`sandhiTone || citationTone`) */
  effectiveTone?: string;
  /** True when the effective tone is explicitly marked solely as neutral tone `⁰` (distinct from `˧`/`³`) */
  neutralTone: boolean;
  /** True when the citation tone is explicitly marked solely as neutral tone `⁰` */
  citationNeutral: boolean;
  /** Checked entering-tone syllable ending in -p, -t, -k, -ʔ or unreleased `̚` */
  checked: boolean;
  /** Recommended duration multiplier from stress + checked syllable structure */
  durationScale: number;
  /** Peak pressure delta in Pa from stress */
  pressureDeltaPa: number;
}

/**
 * Parse IPA suprasegmentals, superscript tone digits (`¹²³⁴⁵` ONLY — plain ASCII `0-9` excluded),
 * Chao tone letters (`˥˦˧˨˩`), left-stem sandhi tone letters (`꜒꜓꜔꜕꜖`), and parenthesized sandhi (`mi˧˧(˦˥˦꜓꜓)`).
 */
export function parseIpaSuprasegmentals(
  raw: string,
  options?: { allowAsciiDigits?: boolean; isUnstressedEnglish?: boolean },
): ParsedIpaSuprasegmentals {
  const trimmed = raw.trim().replace(/^[\[/]+|[\]/]+$/gu, '');
  const linkedAfter = trimmed.includes('‿');
  const stress: 0 | 1 | 2 = trimmed.includes('ˈ') ? 1 : trimmed.includes('ˌ') ? 2 : 0;

  let stepOffsetSt = 0;
  for (const ch of trimmed) {
    if (ch === 'ꜛ') stepOffsetSt += 1.5;
    else if (ch === 'ꜜ') stepOffsetSt -= 1.5;
  }

  // Extract trailing tone cluster including optional `⁻` sandhi and parenthesized sandhi,
  // e.g. `˧˧(˦˥˦꜓꜓)`, `⁴¹⁻⁴⁴`, `˥꜔`, `˩˧꜕꜖`, `⁴⁵`
  const tonePattern = options?.allowAsciiDigits
    ? /([˩˨˧˦˥꜒꜓꜔꜕꜖⁰¹²³⁴⁵1-5]+)?(?:⁻([˩˨˧˦˥꜒꜓꜔꜕꜖⁰¹²³⁴⁵1-5]+))?(?:\(([˩˨˧˦˥꜒꜓꜔꜕꜖⁰¹²³⁴⁵1-5]+)\))?$/u
    : /([˩˨˧˦˥꜒꜓꜔꜕꜖⁰¹²³⁴⁵]+)?(?:⁻([˩˨˧˦˥꜒꜓꜔꜕꜖⁰¹²³⁴⁵]+))?(?:\(([˩˨˧˦˥꜒꜓꜔꜕꜖⁰¹²³⁴⁵]+)\))?$/u;

  let citationTone: string | undefined;
  let sandhiTone: string | undefined;
  let citationNeutral = false;
  let sandhiNeutral = false;

  const cleanForTone = trimmed.replace(/‿$/u, '');
  const m = tonePattern.exec(cleanForTone);
  if (m && (m[1] || m[2] || m[3])) {
    const outsideRaw = m[1] ?? '';
    const dashSandhiRaw = m[2] ?? '';
    const insideRaw = m[3] ?? '';
    const normalizeAscii = (s: string) =>
      options?.allowAsciiDigits
        ? [...s].map((c) => ('12345'.includes(c) ? '˩˨˧˦˥'[Number(c) - 1] : c)).join('')
        : s;

    const outParsed = parseChaoOrSuperscriptDigits(normalizeAscii(outsideRaw));
    const dashParsed = parseChaoOrSuperscriptDigits(normalizeAscii(dashSandhiRaw));
    const inParsed = parseChaoOrSuperscriptDigits(normalizeAscii(insideRaw));

    citationTone = outParsed.citation || inParsed.citation || undefined;
    citationNeutral = outParsed.citation
      ? outParsed.neutralOnly
      : inParsed.citation
        ? inParsed.neutralOnly
        : false;
    // Parenthesized / left-stem sandhi bars and `⁻` suffix denote surface sandhi pitch
    sandhiTone =
      inParsed.sandhi ||
      outParsed.sandhi ||
      dashParsed.sandhi ||
      dashParsed.citation ||
      inParsed.citation ||
      undefined;
    if (sandhiTone) {
      if (inParsed.sandhi || outParsed.sandhi || dashParsed.sandhi) {
        sandhiNeutral = false;
      } else if (dashParsed.citation) {
        sandhiNeutral = dashParsed.neutralOnly;
      } else if (inParsed.citation) {
        sandhiNeutral = inParsed.neutralOnly;
      }
    }
  } else {
    // Check combining tone diacritics (á, à, ǎ, â, etc.)
    const marks = Array.from(cleanForTone.normalize('NFD')).filter((mark) => mark in toneSigns);
    if (marks.length > 0) {
      citationTone = marks.map((mark) => toneSigns[mark]).join('');
    }
  }

  const effectiveTone = sandhiTone ?? citationTone;
  const neutralTone = sandhiTone ? sandhiNeutral : citationNeutral;
  const phones = splitPhoneNotation(trimmed);
  const lastPhone = phones.at(-1) ?? '';
  const lastTraits = lastPhone ? phoneTraits(lastPhone) : null;
  const checked = Boolean(
    lastTraits &&
      ((lastTraits.stop && lastTraits.unreleased) ||
        (phones.length >= 2 && !lastTraits.vowel && ['p', 't', 'k', 'q', 'ʔ'].includes(lastTraits.base))),
  );

  let durationScale = 1.0;
  let pressureDeltaPa = 0;
  if (stress === 1) {
    durationScale *= 1.25;
    pressureDeltaPa = 100;
  } else if (stress === 2) {
    durationScale *= 1.10;
    pressureDeltaPa = 40;
  } else if (options?.isUnstressedEnglish) {
    durationScale *= 0.82;
    pressureDeltaPa = -40;
  }
  if (checked) {
    durationScale *= 0.65;
  }

  return {
    stress,
    stepOffsetSt,
    linkedAfter,
    citationTone,
    sandhiTone,
    effectiveTone,
    neutralTone,
    citationNeutral,
    checked,
    durationScale,
    pressureDeltaPa,
  };
}

/**
 * Extract effective 5-level tone digits (`1..5`).
 * By default, only superscript digits (`¹²³⁴⁵`), Chao bars (`˥˦˧˨˩`), left-stem sandhi bars (`꜒꜓꜔꜕꜖`),
 * parenthesized sandhi, and combining tone marks are treated as tone (plain ASCII `0-9` are NOT tone).
 */
export function writtenToneLevels(raw: string, allowAsciiDigits = false): string | undefined {
  return parseIpaSuprasegmentals(raw, { allowAsciiDigits }).effectiveTone;
}

/** Convert Chao 1..5 tone level into semitone offset relative to `fRefHz`. */
export function chaoLevelToSemitone(
  level: number,
  _fRefHz = 165,
  extraOffsetSt = 0,
  pitchRangeSt?: number,
): number {
  const clampedLevel = Math.max(1, Math.min(5, level));
  const stepSt =
    typeof pitchRangeSt === 'number' && Number.isFinite(pitchRangeSt) && pitchRangeSt > 0
      ? pitchRangeSt / 4
      : 1.8;
  // Uniform 5-level log-F0 scale (default 1.8 st/step, 7.2 st total span centered at -0.6 st):
  // 1 -> -4.2 st, 2 -> -2.4 st, 3 -> -0.6 st, 4 -> +1.2 st, 5 -> +3.0 st
  return -0.6 + (clampedLevel - 3) * stepSt + extraOffsetSt;
}

/**
 * Build Prom-on et al. (2009) 3rd-order qTA target spans for a syllable from its tone levels,
 * primary/secondary stress, upstep/downstep, phrase declination, and segment voicing anchors.
 *  - 1 or 2 levels (e.g. `5`, `55`, `45`, `31`, `23`, `11`): single voiced qTA span with linear target slope
 *  - 3+ levels (e.g. `214`, `454`): two sequential voiced qTA spans capturing the turning point at 0.45
 */
export function buildSyllableQtaTargets(
  sylId: string,
  startSmp: number,
  endSmp: number,
  options: {
    effectiveTone?: string;
    stress?: 0 | 1 | 2;
    stepOffsetSt?: number;
    declinationSt?: number;
    fRefHz?: number;
    voiced?: boolean;
    checked?: boolean;
    neutralTone?: boolean;
    voicedStartSmp?: number;
    pitchRangeSt?: number;
  } = {},
): QtaTargetSpan[] {
  const fRefHz = options.fRefHz ?? 165;
  const stressBoostSt = options.stress === 1 ? 3.0 : options.stress === 2 ? 1.2 : 0;
  const baseShiftSt = stressBoostSt + (options.stepOffsetSt ?? 0) + (options.declinationSt ?? 0);
  const voiced = options.voiced !== false;
  const checked = Boolean(options.checked);
  const pitchRangeSt = options.pitchRangeSt;

  const digits = (options.effectiveTone ?? '')
    .split('')
    .map((d) => Number(d))
    .filter((n) => Number.isFinite(n) && n >= 1 && n <= 5);

  const minVoicedFloorSmp = msToSamples(45);
  const minPreSpanSmp = msToSamples(5);
  let toneStartSmp = startSmp;
  if (
    voiced &&
    options.voicedStartSmp !== undefined &&
    options.voicedStartSmp > startSmp + minPreSpanSmp &&
    options.voicedStartSmp < endSmp
  ) {
    const candidateStart =
      endSmp - options.voicedStartSmp >= minVoicedFloorSmp
        ? options.voicedStartSmp
        : Math.max(startSmp, endSmp - minVoicedFloorSmp);
    if (candidateStart > startSmp + minPreSpanSmp) {
      toneStartSmp = candidateStart;
    }
  }

  const contourStartSmp = toneStartSmp;
  const contourDurSec = Math.max(0.04, (endSmp - contourStartSmp) / SAMPLE_RATE_HZ);

  const prefixSpans = (initialTargetSt: number): QtaTargetSpan[] => {
    const spans: QtaTargetSpan[] = [];
    if (toneStartSmp > startSmp) {
      spans.push({
        id: `${sylId}_unvoiced_pre`,
        span_id: `${sylId}_pre`,
        start_smp: startSmp,
        end_smp: toneStartSmp,
        voiced: false,
        candidates: {
          default: {
            m_st_per_s: 0,
            b_end_st: Number(initialTargetSt.toFixed(2)),
            lambda_per_s: 52,
            source: 'default',
          },
        },
      });
    }
    return spans;
  };

  if (options.neutralTone) {
    const bEnd = chaoLevelToSemitone(2.6, fRefHz, baseShiftSt, pitchRangeSt);
    return [
      ...prefixSpans(bEnd),
      {
        id: `${sylId}_t0`,
        span_id: sylId,
        start_smp: contourStartSmp,
        end_smp: endSmp,
        voiced,
        candidates: {
          default: {
            m_st_per_s: 0,
            b_end_st: Number(bEnd.toFixed(2)),
            lambda_per_s: 26,
            source: 'default',
          },
        },
      },
    ];
  }

  if (digits.length === 0) {
    // Intonational stress/neutral pitch target (e.g. English stressed vs unstressed syllable)
    const bEnd = (options.stress === 0 ? -1.0 : 0) + baseShiftSt;
    const mSlope = options.stress === 1 ? -4.5 : 0;
    return [
      ...prefixSpans(bEnd),
      {
        id: `${sylId}_t0`,
        span_id: sylId,
        start_smp: contourStartSmp,
        end_smp: endSmp,
        voiced,
        candidates: {
          default: {
            m_st_per_s: mSlope,
            b_end_st: Number(bEnd.toFixed(2)),
            lambda_per_s: 36,
            source: 'default',
          },
        },
      },
    ];
  }

  if (digits.length === 1 || (digits.length === 2 && digits[0] === digits[1])) {
    const bEnd = chaoLevelToSemitone(digits[0], fRefHz, baseShiftSt, pitchRangeSt);
    return [
      ...prefixSpans(bEnd),
      {
        id: `${sylId}_t0`,
        span_id: sylId,
        start_smp: contourStartSmp,
        end_smp: endSmp,
        voiced,
        candidates: {
          default: {
            m_st_per_s: 0,
            b_end_st: Number(bEnd.toFixed(2)),
            lambda_per_s: checked ? 50 : 46,
            source: 'default',
          },
        },
      },
    ];
  }

  if (digits.length === 2) {
    const stStart = chaoLevelToSemitone(digits[0], fRefHz, baseShiftSt, pitchRangeSt);
    const stEnd = chaoLevelToSemitone(digits[1], fRefHz, baseShiftSt, pitchRangeSt);
    const slope = Math.max(-95, Math.min(95, (stEnd - stStart) / contourDurSec));
    const startHz = stToHz(stEnd - slope * contourDurSec, fRefHz);
    const safeSlope = Number.isFinite(startHz) && startHz > 0 ? slope : 0;
    return [
      ...prefixSpans(stStart),
      {
        id: `${sylId}_t0`,
        span_id: sylId,
        start_smp: contourStartSmp,
        end_smp: endSmp,
        voiced,
        candidates: {
          default: {
            m_st_per_s: Number(safeSlope.toFixed(2)),
            b_end_st: Number(stEnd.toFixed(2)),
            lambda_per_s: checked ? 50 : 46,
            source: 'default',
          },
        },
      },
    ];
  }

  // Complex 3+ digit contour (e.g. 214, 454): split into 2 qTA spans at 0.45 of the voiced contour
  const midSmp = contourStartSmp + Math.round((endSmp - contourStartSmp) * 0.45);
  const dur1 = Math.max(0.025, (midSmp - contourStartSmp) / SAMPLE_RATE_HZ);
  const dur2 = Math.max(0.025, (endSmp - midSmp) / SAMPLE_RATE_HZ);
  const st0 = chaoLevelToSemitone(digits[0], fRefHz, baseShiftSt, pitchRangeSt);
  const st1 = chaoLevelToSemitone(digits[1], fRefHz, baseShiftSt, pitchRangeSt);
  const st2 = chaoLevelToSemitone(digits[digits.length - 1], fRefHz, baseShiftSt, pitchRangeSt);
  const m1 = Math.max(-95, Math.min(95, (st1 - st0) / dur1));
  const m2 = Math.max(-95, Math.min(95, (st2 - st1) / dur2));

  return [
    ...prefixSpans(st0),
    {
      id: `${sylId}_t0`,
      span_id: `${sylId}_a`,
      start_smp: contourStartSmp,
      end_smp: Math.max(contourStartSmp + 1, midSmp),
      voiced,
      candidates: {
        default: {
          m_st_per_s: Number(m1.toFixed(2)),
          b_end_st: Number(st1.toFixed(2)),
          lambda_per_s: 48,
          source: 'default',
        },
      },
    },
    {
      id: `${sylId}_t1`,
      span_id: `${sylId}_b`,
      start_smp: Math.max(contourStartSmp + 1, midSmp),
      end_smp: Math.max(midSmp + 2, endSmp),
      voiced,
      candidates: {
        default: {
          m_st_per_s: Number(m2.toFixed(2)),
          b_end_st: Number(st2.toFixed(2)),
          lambda_per_s: 48,
          source: 'default',
        },
      },
    },
  ];
}
