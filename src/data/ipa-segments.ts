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
const IPA_MODIFIER_CLASS = '\\p{M}ʰʱʷꟹᵝʲᶨˠˤʶˀˁᵚᶤ˞ʴʼⁿˡːˑ˘˔˕˖˗˓˒˚ˬ˭ᶿᵡᵠᵞᵟᵊᶣᶹᶽᶝᶻˢᶼᶳᶾᶴᵛᶠˣᶡ';
const suffix = new RegExp(`[${IPA_MODIFIER_CLASS}]`, 'u');

export const FRICATIVE_SUPERSCRIPT_MAP: Readonly<Record<string, string>> = {
  'ᶽ': 'ʑ',
  'ᶨ': 'ʝ',
  'ᶝ': 'ɕ',
  'ᶻ': 'z',
  'ˢ': 's',
  'ᶼ': 'ʐ',
  'ᶳ': 'ʂ',
  'ᶾ': 'ʒ',
  'ᶴ': 'ʃ',
  'ᵛ': 'v',
  'ᶠ': 'f',
  'ᶿ': 'θ',
  'ᵟ': 'ð',
  'ᵠ': 'ɸ',
  'ᵞ': 'ɣ',
  'ˣ': 'x',
  'ᵡ': 'χ',
};
const boundary = /[\s.,;·|‖#‿ꜛꜜ↑↓↗↘ˈˌ/\[\]()˥˦˧˨˩꜒꜓꜔꜕꜖⁰¹²³⁴⁵⁶⁷⁸⁹⁻0-9]/u;
const ties = new Set(['͡', '͜', '͢']);
const DOTTED_CIRCLE = '\u25cc';
const AFFRICATE_LIGATURE_MAP: Readonly<Record<string, string>> = {
  'ʦ': 'ts',
  'ʣ': 'dz',
  'ʧ': 'tʃ',
  'ʤ': 'dʒ',
  'ʨ': 'tɕ',
  'ʥ': 'dʑ',
  'ꭧ': 'tʂ',
  'ꭦ': 'dʐ',
};
const AFFRICATE_STOPS = new Set(Array.from('pbtdʈɖȶȡcɟkɡqɢʡ'));
const AFFRICATE_FRICATIVES = new Set(Array.from('ɸβfvθðszʃʒʂʐɕʑçʝxɣχʁħʕʜʢhɦɬɮꞎ𝼅'));
const AFFRICATE_PLACE_MARKS = new Set(['\u031f', '\u0320', '\u032a', '\u033c', '\u0346', '\u0347']);
const AFFRICATE_CANON_PREFIX_RULES: ReadonlyArray<readonly [string, string, boolean]> = [
  ['ȶɕ', 'tɕ', false],
  ['t\u0320ɕ', 'tɕ', false],
  ['c\u031fɕ', 'tɕ', false],
  ['ȡʑ', 'dʑ', false],
  ['d\u0320ʑ', 'dʑ', false],
  ['ɟ\u031fʑ', 'dʑ', false],
  ['ʈʂ', 'tʂ', false],
  ['t\u0320ʂ', 'tʂ', false],
  ['ɖʐ', 'dʐ', false],
  ['d\u0320ʐ', 'dʐ', false],
  ['t\u0320ʃ', 'tʃ', false],
  ['d\u0320ʒ', 'dʒ', false],
  ['p\u032af\u032a', 'pf', false],
  ['p\u032af', 'pf', false],
  ['pf\u032a', 'pf', false],
  ['b\u032av\u032a', 'b\u032av', false],
  ['b\u032av', 'b\u032av', false],
  ['bv\u032a', 'b\u032av', false],
  ['bv', 'b\u032av', true],
  ['t\u032aθ\u032a', 't\u032aθ', false],
  ['t\u032aθ', 't\u032aθ', false],
  ['tθ\u032a', 't\u032aθ', false],
  ['tθ', 't\u032aθ', true],
  ['d\u032að\u032a', 'd\u032að', false],
  ['d\u032að', 'd\u032að', false],
  ['dð\u032a', 'd\u032að', false],
  ['dð', 'd\u032að', true],
  ['t\u032as\u032a', 't\u032as\u032a', false],
  ['t\u032as', 't\u032as\u032a', true],
  ['ts\u032a', 't\u032as\u032a', true],
  ['d\u032az\u032a', 'd\u032az\u032a', false],
  ['d\u032az', 'd\u032az\u032a', true],
  ['dz\u032a', 'd\u032az\u032a', true],
  ['t\u0320s\u0320', 't\u0320s\u0320', false],
  ['t\u0320s', 't\u0320s\u0320', true],
  ['ts\u0320', 't\u0320s\u0320', true],
  ['d\u0320z\u0320', 'd\u0320z\u0320', false],
  ['d\u0320z', 'd\u0320z\u0320', true],
  ['dz\u0320', 'd\u0320z\u0320', true],
  ['t\u0347s\u0347', 't\u0347s\u0347', false],
  ['t\u0347s', 't\u0347s\u0347', true],
  ['ts\u0347', 't\u0347s\u0347', true],
  ['d\u0347z\u0347', 'd\u0347z\u0347', false],
  ['d\u0347z', 'd\u0347z\u0347', true],
  ['dz\u0347', 'd\u0347z\u0347', true],
  ['p\u0346f\u0346', 'p\u0346f\u0346', false],
  ['p\u0346f', 'p\u0346f\u0346', true],
  ['pf\u0346', 'p\u0346f\u0346', true],
  ['b\u0346v\u0346', 'b\u0346v\u0346', false],
  ['b\u0346v', 'b\u0346v\u0346', true],
  ['bv\u0346', 'b\u0346v\u0346', true],
  ['t\u033cθ\u033c', 't\u033cθ\u033c', false],
  ['t\u033cθ', 't\u033cθ\u033c', true],
  ['tθ\u033c', 't\u033cθ\u033c', true],
  ['d\u033cð\u033c', 'd\u033cð\u033c', false],
  ['d\u033cð', 'd\u033cð\u033c', true],
  ['dð\u033c', 'd\u033cð\u033c', true],
  ['tꞎ', 'ʈꞎ', false],
  ['d𝼅', 'ɖ𝼅', false],
];

const AFFRICATE_EQUIV_GROUPS: ReadonlyArray<{
  canon: string;
  forms: ReadonlyArray<readonly [string, string]>;
  ligatures?: readonly string[];
}> = [
  { canon: 'tɕ', forms: [['t', 'ɕ'], ['ȶ', 'ɕ'], ['t̠', 'ɕ'], ['c̟', 'ɕ']], ligatures: ['ʨ'] },
  { canon: 'dʑ', forms: [['d', 'ʑ'], ['ȡ', 'ʑ'], ['d̠', 'ʑ'], ['ɟ̟', 'ʑ']], ligatures: ['ʥ'] },
  { canon: 'tʂ', forms: [['t', 'ʂ'], ['ʈ', 'ʂ'], ['t̠', 'ʂ']], ligatures: ['ꭧ'] },
  { canon: 'dʐ', forms: [['d', 'ʐ'], ['ɖ', 'ʐ'], ['d̠', 'ʐ']], ligatures: ['ꭦ'] },
  { canon: 'ts', forms: [['t', 's']], ligatures: ['ʦ'] },
  { canon: 'dz', forms: [['d', 'z']], ligatures: ['ʣ'] },
  { canon: 'tʃ', forms: [['t', 'ʃ'], ['t̠', 'ʃ']], ligatures: ['ʧ'] },
  { canon: 'dʒ', forms: [['d', 'ʒ'], ['d̠', 'ʒ']], ligatures: ['ʤ'] },
  { canon: 'pf', forms: [['p', 'f'], ['p̪', 'f'], ['p̪', 'f̪'], ['p', 'f̪']] },
  { canon: 'b̪v', forms: [['b̪', 'v'], ['b̪', 'v̪'], ['b', 'v̪'], ['b', 'v']] },
  { canon: 't̪θ', forms: [['t̪', 'θ'], ['t̪', 'θ̪'], ['t', 'θ̪'], ['t', 'θ']] },
  { canon: 'd̪ð', forms: [['d̪', 'ð'], ['d̪', 'ð̪'], ['d', 'ð̪'], ['d', 'ð']] },
  { canon: 'ɡɣ', forms: [['ɡ', 'ɣ'], ['g', 'ɣ']] },
  { canon: 'pɸ', forms: [['p', 'ɸ']] },
  { canon: 'bβ', forms: [['b', 'β']] },
  { canon: 'cç', forms: [['c', 'ç']] },
  { canon: 'ɟʝ', forms: [['ɟ', 'ʝ']] },
  { canon: 'kx', forms: [['k', 'x']] },
  { canon: 'qχ', forms: [['q', 'χ']] },
  { canon: 'ɢʁ', forms: [['ɢ', 'ʁ']] },
  { canon: 'ʡħ', forms: [['ʡ', 'ħ']] },
  { canon: 'ʡʕ', forms: [['ʡ', 'ʕ']] },
  { canon: 'tɬ', forms: [['t', 'ɬ']] },
  { canon: 'dɮ', forms: [['d', 'ɮ']] },
  { canon: 't̪s̪', forms: [['t̪', 's̪'], ['t̪', 's'], ['t', 's̪']] },
  { canon: 'd̪z̪', forms: [['d̪', 'z̪'], ['d̪', 'z'], ['d', 'z̪']] },
  { canon: 't̠s̠', forms: [['t̠', 's̠'], ['t̠', 's'], ['t', 's̠']] },
  { canon: 'd̠z̠', forms: [['d̠', 'z̠'], ['d̠', 'z'], ['d', 'z̠']] },
  { canon: 't͇s͇', forms: [['t͇', 's͇'], ['t͇', 's'], ['t', 's͇']] },
  { canon: 'd͇z͇', forms: [['d͇', 'z͇'], ['d͇', 'z'], ['d', 'z͇']] },
  { canon: 'p͆f͆', forms: [['p͆', 'f͆'], ['p͆', 'f'], ['p', 'f͆']] },
  { canon: 'b͆v͆', forms: [['b͆', 'v͆'], ['b͆', 'v'], ['b', 'v͆']] },
  { canon: 't̼θ̼', forms: [['t̼', 'θ̼'], ['t̼', 'θ'], ['t', 'θ̼']] },
  { canon: 'd̼ð̼', forms: [['d̼', 'ð̼'], ['d̼', 'ð'], ['d', 'ð̼']] },
  { canon: 'ʈꞎ', forms: [['ʈ', 'ꞎ'], ['t', 'ꞎ']] },
  { canon: 'ɖ𝼅', forms: [['ɖ', '𝼅'], ['d', '𝼅']] },
];

const SPACING_TO_COMBINING: Readonly<Record<string, string>> = {
  '\u25cc': '',
  '˖': '\u031f',
  '˗': '\u0320',
  '˔': '\u031d',
  '˕': '\u031e',
  '˒': '\u0339',
  '˓': '\u031c',
  '\u0357': '\u0339',
  '\u0351': '\u031c',
  '˘': '\u0306',
  '\u0311': '\u032f',
  '˚': '\u0325',
  'ˬ': '\u032c',
  'g': 'ɡ',
};

/**
 * Canonicalize equivalent affricate spellings to one internal lookup key
 * while leaving non-affricate symbols and user-written annotation text untouched.
 */
export function canonicalizeAffricateIpa(raw: string): string {
  const trimmed = (raw ?? '').trim();
  if (!trimmed || trimmed === 'sil' || trimmed === 'sp' || trimmed === 'pau' || trimmed === '<blank>') {
    return raw;
  }
  let changed = /[ʦʣʧʤʨʥꭧꭦ]/u.test(trimmed);
  let sWork = trimmed.replace(/[ʦʣʧʤʨʥꭧꭦ]/gu, (ch) => AFFRICATE_LIGATURE_MAP[ch] ?? ch);
  sWork = sWork.normalize('NFD').replaceAll('c\u0327', 'ç');
  sWork = Array.from(sWork, (ch) => SPACING_TO_COMBINING[ch] ?? ch).join('');

  if (sWork.includes('͡') || sWork.includes('͜') || sWork.includes('͢')) {
    const parts = sWork.split(/[͜͢͡]/u).filter(Boolean);
    if (parts.length !== 2) {
      return changed ? sWork.normalize('NFC') : raw;
    }
    const stripRe = new RegExp(`[${IPA_MODIFIER_CLASS}]`, 'gu');
    const b1 = parts[0].replace(stripRe, '');
    const b2 = parts[1].replace(stripRe, '');
    if (!AFFRICATE_STOPS.has(b1) || !AFFRICATE_FRICATIVES.has(b2)) {
      return changed ? sWork.normalize('NFC') : raw;
    }
    const oppositePlace =
      (parts[0].includes('\u031f') && parts[1].includes('\u0320'))
      || (parts[0].includes('\u0320') && parts[1].includes('\u031f'))
      || (parts[0].includes('\u033a') && parts[1].includes('\u033b'))
      || (parts[0].includes('\u033b') && parts[1].includes('\u033a'));
    if (oppositePlace) {
      return changed ? sWork.normalize('NFC') : raw;
    }
    sWork = parts[0] + parts[1];
    changed = true;
  }

  if (trimmed.includes('g') && sWork.startsWith('ɡɣ')) {
    changed = true;
  }

  for (const [prefix, canon, guardPlaceTail] of AFFRICATE_CANON_PREFIX_RULES) {
    if (!sWork.startsWith(prefix)) continue;
    const rest = sWork.slice(prefix.length);
    const nextCh = Array.from(rest)[0] ?? '';
    if (guardPlaceTail && AFFRICATE_PLACE_MARKS.has(nextCh)) continue;
    if (prefix !== canon) {
      sWork = canon + rest;
      changed = true;
    }
    break;
  }

  return changed ? sWork.normalize('NFC') : raw;
}

function rawAffricatePairKey(ipa: string): string {
  return ipa
    .replaceAll(DOTTED_CIRCLE, '')
    .normalize('NFD')
    .replace(/[͜͢͡\u0318\u0319]/gu, '')
    .replaceAll('g', 'ɡ')
    .replaceAll('̊', '̥');
}

export function recordedConsonantKey(ipa: string): string {
  return canonicalizeAffricateIpa(ipa)
    .replaceAll(DOTTED_CIRCLE, '')
    .normalize('NFD')
    .replace(/[͜͢͡]/gu, '')
    .replaceAll('g', 'ɡ')
    .replaceAll('̊', '̥');
}

const referenceAffricates = [
  'pɸ', 'bβ', 'p̪f', 'p̪f̪', 'pf̪', 'b̪v', 'b̪v̪', 'bv̪', 'p͆f͆', 'p͆f', 'pf͆', 'b͆v͆', 'b͆v', 'bv͆',
  't̼θ̼', 't̼θ', 'tθ̼', 'd̼ð̼', 'd̼ð', 'dð̼',
  't̪s̪', 't̪s', 'ts̪', 'd̪z̪', 'd̪z', 'dz̪', 't̪θ', 't̪θ̪', 'tθ̪', 'd̪ð', 'd̪ð̪', 'dð̪',
  't̠s̠', 't̠s', 'ts̠', 'd̠z̠', 'd̠z', 'dz̠', 't͇s͇', 't͇s', 'ts͇', 'd͇z͇', 'd͇z', 'dz͇',
  't̠ʃ', 'd̠ʒ', 't̠ɕ', 'd̠ʑ', 't̠ʂ', 'd̠ʐ', 'c̟ɕ', 'ɟ̟ʑ',
  'cç', 'ɟʝ', 'kx', 'ɡɣ', 'qχ', 'ɢʁ', 'ʡħ', 'ʡʕ', 'tɬ', 'dɮ', 'ʈꞎ', 'tꞎ', 'ɖ𝼅', 'd𝼅',
];
const affricatePairs = new Set([
  'tɕ', 'tʂ', 'ts', 'tʃ', 'dʑ', 'dʐ', 'dʒ', 'dz', 'ʈʂ', 'ɖʐ', 'ȶɕ', 'ȡʑ',
  ...referenceAffricates,
].map(rawAffricatePairKey));
const trialReferenceConsonants = new Set([
  'q', 'pɸ', 'p̪f', 't̪θ', 'cç', 'kx', 'qχ', 'tɬ',
  'pɸʰ', 'p̪fʰ', 't̪θʰ', 'cçʰ', 'kxʰ', 'qχʰ',
  'ɬ', 'ʎ',
].map(recordedConsonantKey));

/** Return all equivalent untied, tied, and ligature spellings for an affricate symbol. */
export function affricateEquivalenceVariants(symbol: string): string[] {
  const cleaned = normalizedPhone(symbol).replace(/[͜͢͡]/gu, '').replaceAll('g', 'ɡ');
  const canon = canonicalizeAffricateIpa(cleaned);
  const canonNfc = canon.normalize('NFC');
  const out = new Set<string>([symbol, cleaned, canon, canonNfc]);
  const sortedGroups = [...AFFRICATE_EQUIV_GROUPS].sort((a, b) => b.canon.length - a.canon.length);
  const matched = sortedGroups.find((group) => canonNfc.startsWith(group.canon));
  if (matched) {
    const restNfc = canonNfc.slice(matched.canon.length);
    for (const [l1, l2] of matched.forms) {
      out.add(`${l1}${l2}${restNfc}`);
      out.add(`${l1}\u0361${l2}${restNfc}`);
      out.add(`${l1}${l2}${restNfc}`.normalize('NFC'));
      out.add(`${l1}\u0361${l2}${restNfc}`.normalize('NFC'));
    }
    for (const lig of matched.ligatures ?? []) {
      out.add(`${lig}${restNfc}`);
      out.add(`${lig}${restNfc}`.normalize('NFC'));
    }
  }
  return [...out].filter(Boolean);
}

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
  const firstNfd = first.normalize('NFD');
  const secondNfd = parts.join('').normalize('NFD');
  if (
    (firstNfd.includes('\u0318') && secondNfd.includes('\u0319'))
    || (firstNfd.includes('\u0319') && secondNfd.includes('\u0318'))
  ) {
    return null;
  }
  for (let candidate = parts.length; candidate > 0; candidate--) {
    const pair = first + parts.slice(0, candidate).join('');
    if (affricatePairs.has(rawAffricatePairKey(pair))) {
      return { text: parts.join(''), next: end };
    }
  }
  return null;
}

function hasNonSyllabicGlideAt(glyphs: readonly string[], vowelIndex: number): boolean {
  if (/[\u032F\u0311]/u.test((glyphs[vowelIndex] ?? '').normalize('NFD'))) {
    return true;
  }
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
  // Preserve creaky/breathy phonation diacritics written after Chao tone bars (e.g. `ma˨˩̰`, `pʰa˥̤`)
  // and transfer them onto the syllable nucleus instead of dropping them as orphaned suffixes.
  const tonePhonationMarks: string[] = [];
  const withoutTonePhonation = withoutToneParen.replace(
    /([˥˦˧˨˩꜒꜓꜔꜕꜖]+)([\u0330\u0324]+)/gu,
    (_m, bars: string, marks: string) => {
      for (const ch of marks) {
        if (!tonePhonationMarks.includes(ch)) tonePhonationMarks.push(ch);
      }
      return bars;
    },
  );
  const glyphs = Array.from(withoutTonePhonation);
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
    // Merge rising diphthongs whose leading vowel carries a non-syllabic mark (e.g. `ȏ̜ʊ`, `i̯a`).
    if (
      isVowelGlyph(Array.from(segment)[0] ?? '') &&
      /[\u032F\u0311]/u.test(segment.normalize('NFD')) &&
      index < glyphs.length &&
      isVowelGlyph(glyphs[index]) &&
      !hasNonSyllabicGlideAt(glyphs, index)
    ) {
      segment += glyphs[index++];
      const nucSuffix = collectSuffixes(glyphs, index);
      segment += nucSuffix.text;
      index = nucSuffix.next;
    }
    // Preserve diphthongs marked explicitly with a non-syllabic glide diacritic (e.g. aɪ̯).
    while (
      isVowelGlyph(Array.from(segment)[0] ?? '') &&
      index < glyphs.length &&
      isVowelGlyph(glyphs[index]) &&
      hasNonSyllabicGlideAt(glyphs, index)
    ) {
      segment += glyphs[index++];
      const glideSuffix = collectSuffixes(glyphs, index);
      segment += glideSuffix.text;
      index = glideSuffix.next;
    }
    const segTraits = phoneTraits(segment);
    if (segment.includes('ʰ') && !segTraits.stop && !segTraits.fricative) {
      // Non-stop, non-fricative phone carrying voiceless aspiration `ʰ` (e.g. `mʰ`, `nʰ`, `lʰ`, `aʰ`):
      // decompose cleanly into base segment + independent glottal `[h]` (or `[hː]` for `ʰʰ`), preserving `ʱ` murmur.
      const hCount = (segment.match(/ʰ/gu) ?? []).length;
      const baseSeg = segment.replace(/ʰ+/gu, '');
      if (baseSeg) out.push(baseSeg);
      out.push(hCount >= 2 ? 'hː' : 'h');
    } else if (segment.includes('ʰ') && (segTraits.base === 'h' || segTraits.base === 'ɦ')) {
      out.push(segment.replace(/ʰ+/gu, ''));
    } else {
      out.push(segment);
    }
    hadBoundary = false;
  }
  if (tonePhonationMarks.length > 0 && out.length > 0) {
    let targetIdx = -1;
    for (let i = out.length - 1; i >= 0; i--) {
      const tr = phoneTraits(out[i]);
      if ((tr.vowel && !tr.nonSyllabic) || tr.syllabic) {
        targetIdx = i;
        break;
      }
    }
    if (targetIdx < 0) {
      for (let i = out.length - 1; i >= 0; i--) {
        if (phoneTraits(out[i]).voiced) {
          targetIdx = i;
          break;
        }
      }
    }
    if (targetIdx >= 0) {
      for (const mark of tonePhonationMarks) {
        out[targetIdx] = combineIpaDiacritic(out[targetIdx], mark);
      }
    }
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
  '˒': '̹',
  '˓': '̜',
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
  if (parts.length >= 2 && parts.every((part) => isVowelGlyph(Array.from(part)[0] ?? ''))) {
    return parts;
  }
  return [raw];
}

function isVowelGlyph(ch: string): boolean {
  if (!ch) return false;
  const baseCh = Array.from(ch.normalize('NFD'))[0] ?? '';
  return !!baseCh && vowels.includes(baseCh);
}

export function normalizedPhone(raw: string): string {
  const preNormalized = raw
    .replace(/[ʦʣʧʤʨʥꭧꭦ]/gu, (ch) => AFFRICATE_LIGATURE_MAP[ch] ?? ch)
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
const stops = new Set(Array.from('pbtdʈɖȶȡcɟkɡgqɢʡʔɓɗᶑʄɠʛ'));
const voiceless = new Set(Array.from('ptʈȶckqʡʔɸfθsʃʂɕçxχħʜhɬʍɧꞎʘǀǃǂǁ'));
const nasals = 'mɱnɳȵɲŋɴ';
const sonorants = new Set(Array.from(nasals + 'lɭʎʟɹɻjɰwʋɥrʀʙɾɽⱱɺ'));
const fricatives = new Set(Array.from('ɸβfvθðszʃʒʂʐɕʑçʝxɣχʁħʕʜʢhɦɬɮʍɧꞎ𝼅'));

export type PhoneReleaseMode = 'oral' | 'unreleased' | 'nasal' | 'lateral';

export function phoneTraits(raw: string) {
  const text = normalizedPhone(raw);
  const base = text
    .replace(/\([˥˦˧˨˩꜒꜓꜔꜕꜖⁰¹²³⁴⁵⁶⁷⁸⁹\s]+\)/gu, '')
    .replace(new RegExp(`[${IPA_MODIFIER_CLASS}˥˦˧˨˩꜒꜓꜔꜕꜖⁰¹²³⁴⁵⁶⁷⁸⁹0-9\\u25cc]`, 'gu'), '');
  const baseChars = Array.from(base);
  const first = baseChars[0] ?? '';
  const second = baseChars[1] ?? '\0';
  const isAffricate = stops.has(first) && fricatives.has(second);
  let lengthScale = 1.0;
  const longCount = (raw.match(/ː/gu) ?? []).length;
  const hasHalfLong = raw.includes('ˑ');
  const hasExtraShort = text.includes('\u0306') || raw.includes('˘');
  if ((longCount > 0 || hasHalfLong) && !hasExtraShort) {
    if (longCount > 0) lengthScale *= Math.min(2.4, 1.65 ** longCount);
    if (hasHalfLong) lengthScale *= 1.30;
    lengthScale = Math.min(2.4, lengthScale);
  } else if (hasExtraShort && longCount === 0 && !hasHalfLong) {
    lengthScale *= 0.65;
  }

  const hasVoicelessMark = text.includes('̥');
  const hasVoicedMark = text.includes('̬');
  const baseVoiced = !!first && (isAffricate && first === 'ʡ' ? !voiceless.has(second) : !voiceless.has(first));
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

  const vowelBaseCount = baseChars.filter((ch) => vowels.includes(ch)).length;
  const isMultiVowelDiphthong = vowelBaseCount >= 2 && vowels.includes(first);
  const hasSyllabic = text.includes('\u0329');
  let hasNonSyllabic = text.includes('\u032F');
  if (isMultiVowelDiphthong && hasNonSyllabic) {
    const dipParts = splitDiphthongParts(raw);
    hasNonSyllabic = dipParts.length >= 2 && dipParts.every((part) => normalizedPhone(part).includes('\u032F'));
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

  const rawAspCount = (raw.match(/[ʰʱ]/gu) ?? []).length;
  const aspirationLevel: 0 | 1 | 2 = rawAspCount >= 2 ? 2 : rawAspCount === 1 ? 1 : 0;

  return {
    base,
    vowel: !!first && vowels.includes(first),
    stop: stops.has(first),
    affricate: isAffricate,
    fricative: !!first && fricatives.has(first),
    nasal: !!first && nasals.includes(first),
    sonorant: sonorants.has(first),
    voiced,
    aspirated: aspirationLevel > 0,
    aspirationLevel,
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
const coronalBases = new Set(Array.from('tdʈɖȶȡɗnɳȵθðszʃʒʂʐɕʑlɭɬɮꞎ𝼅ɹɻr'));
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
  [['\u0339', '\u0357', '˒'], ['\u031c', '\u0351', '˓']],
  [['\u0318'], ['\u0319']],
  [['\u033a'], ['\u033b']],
  [['\u0325', '\u030a', '˚'], ['\u032c', 'ˬ']],
  [['\u0329', '\u030d'], ['\u032f', '\u0311']],
  [['\u0324'], ['\u0330']],
  [['\u031a'], ['ʰ', 'ʱ', 'ⁿ', 'ˡ']],
  [['ⁿ'], ['ˡ']],
  [['ː', 'ˑ'], ['\u0306', '˘']],
  [['ʷ', 'ꟹ', 'ᵝ', 'ᶣ'], ['\u031c', '\u0351', '˓']],
  [['ʲ', 'ᶨ', 'ᶣ'], ['ˠ', 'ˤ', 'ˁ', '\u0334']],
  [['\u0348'], ['ʰ', 'ʱ', '\u032c', 'ˬ']],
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
  return ipa.replace(/[̥̊˚]/gu, '');
}

const VOICELESS_TO_VOICED: Readonly<Record<string, string>> = {
  p: 'b', t: 'd', ʈ: 'ɖ', ȶ: 'ȡ', c: 'ɟ', k: 'ɡ', q: 'ɢ',
  ɸ: 'β', f: 'v', θ: 'ð', s: 'z', ʃ: 'ʒ', ʂ: 'ʐ', ɕ: 'ʑ',
  ç: 'ʝ', x: 'ɣ', χ: 'ʁ', ħ: 'ʕ', ʜ: 'ʢ', h: 'ɦ', ɬ: 'ɮ', ʍ: 'w', ꞎ: '𝼅',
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
  if (!hasVoiceless && !hasVoiced) return raw;
  if (hasVoiceless && hasVoiced) {
    return text.replace(/[\u0325\u032c]/gu, '').normalize('NFC');
  }

  const baseChars = Array.from(
    text
      .replace(/\([˥˦˧˨˩꜒꜓꜔꜕꜖⁰¹²³⁴⁵⁶⁷⁸⁹\s]+\)/gu, '')
      .replace(new RegExp(`[${IPA_MODIFIER_CLASS}͜͢͡ˈˌ˥˦˧˨˩꜒꜓꜔꜕꜖⁰¹²³⁴⁵⁶⁷⁸⁹0-9\\u25cc]`, 'gu'), ''),
  );
  if (!baseChars.length) return raw;

  if (hasVoiced) {
    if (text.includes('\u0348')) {
      return text.replace(/[\u0348\u032c]/gu, '').normalize('NFC');
    }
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

/** Fold repeated aspiration marks (`ʰʰ` -> `ʰ`, `ʱʱ` -> `ʱ`) for canonical pose/engine lookup while keeping timeline spelling intact. */
function foldRepeatedAspiration(ipa: string): string {
  return ipa.replace(/ʰ{2,}/gu, 'ʰ').replace(/ʱ{2,}/gu, 'ʱ');
}

/** Canonical symbol used for pose and synthesis lookup while keeping written annotation spelling intact. */
export function poseLookupIpa(ipa: string): string {
  const withoutTones = foldRepeatedAspiration(
    stripIpaToneDiacritics(ipa)
      .replace(/\([˥˦˧˨˩꜒꜓꜔꜕꜖⁰¹²³⁴⁵\s]+\)/gu, '')
      .replace(/[˥˦˧˨˩꜒꜓꜔꜕꜖⁰¹²³⁴⁵ꜛꜜ↗↘]/gu, ''),
  );
  return canonicalizeAffricateIpa(nasalPoseIpa(resolveVoicingCounterpart(canonicalizeAffricateIpa(withoutTones))));
}

/** Neural-engine span IPA lookup that preserves nasal devoicing rings (`m̥, n̥, ŋ̊`) while normalizing tones/affricates. */
export function neuralSpanLookupIpa(ipa: string): string {
  const withoutTones = foldRepeatedAspiration(
    stripIpaToneDiacritics(ipa)
      .replace(/\([˥˦˧˨˩꜒꜓꜔꜕꜖⁰¹²³⁴⁵\s]+\)/gu, '')
      .replace(/[˥˦˧˨˩꜒꜓꜔꜕꜖⁰¹²³⁴⁵ꜛꜜ↗↘]/gu, ''),
  );
  return canonicalizeAffricateIpa(resolveVoicingCounterpart(canonicalizeAffricateIpa(withoutTones)));
}

/**
 * True when the final phone of a syllable is a coda glottal stop `ʔ` preceded by a vowel
 * or syllabic sonorant nucleus (excludes syllable-initial hard-attack `ʔ`, standalone `[ʔ]`,
 * and intervocalic `ʔ` inside a multi-vowel token).
 */
export function isSyllableFinalGlottalStop(phones: readonly string[]): boolean {
  if (phones.length < 2) return false;
  const lastTraits = phoneTraits(phones[phones.length - 1]);
  if (lastTraits.base !== 'ʔ' || lastTraits.vowel) return false;
  for (let i = 0; i < phones.length - 1; i++) {
    const t = phoneTraits(phones[i]);
    if ((t.vowel && !t.nonSyllabic) || t.syllabic) return true;
  }
  return false;
}

/**
 * Resolve syllable-level `coda_release` (`'glottal' | 'unreleased' | undefined`):
 *  - Cross-linguistic coda `ʔ` (preceded by a vocalic/syllabic nucleus) -> `'glottal'`
 *  - Explicit unreleased mark `̚` on any coda stop -> `'unreleased'`
 *  - Bare `-p/-t/-k/-q` coda when `allowImplicitStopCoda` is true (Sinitic dialects / Cantonese / MC / toned IPA) -> `'unreleased'`
 */
export function resolveCodaReleaseForSyllable(
  phones: readonly string[],
  options?: { checked?: boolean; allowImplicitStopCoda?: boolean },
): 'glottal' | 'unreleased' | undefined {
  if (!phones.length) return undefined;
  if (isSyllableFinalGlottalStop(phones)) return 'glottal';
  const lastTraits = phoneTraits(phones[phones.length - 1]);
  if (lastTraits.stop && lastTraits.unreleased) return 'unreleased';
  if (
    options?.checked &&
    options?.allowImplicitStopCoda &&
    phones.length >= 2 &&
    lastTraits.stop &&
    !lastTraits.affricate &&
    !lastTraits.aspirated &&
    ['p', 't', 'k', 'q'].includes(lastTraits.base)
  ) {
    return 'unreleased';
  }
  return undefined;
}

/**
 * Parse fricativized vowel notation (tie-bar `i͡ʝ`/`i͡ʑ` or fricative superscript `iᶨ`/`iᶽ`/`uᵛ`/`iᶻ`).
 * Returns `{ vowelPart, fricativePart, weight }` or `null` for plain vowels / palatalized consonants (`tᶨ`).
 */
export function parseFricativizedVowel(
  raw: string,
): { vowelPart: string; fricativePart: string; weight: number } | null {
  const trimmed = stripDottedCirclePlaceholders(raw).trim();
  if (!trimmed) return null;
  const clean = trimmed
    .replace(/\([˥˦˧˨˩꜒꜓꜔꜕꜖⁰¹²³⁴⁵\s]+\)/gu, '')
    .replace(/[˥˦˧˨˩꜒꜓꜔꜕꜖⁰¹²³⁴⁵ꜛꜜ↗↘ˈˌ]/gu, '');
  if (clean.includes('͡') || clean.includes('͜') || clean.includes('͢')) {
    const parts = clean.split(/[͜͢͡]/u).map((p) => p.trim()).filter(Boolean);
    if (parts.length !== 2) return null;
    const t1 = phoneTraits(parts[0]);
    const t2 = phoneTraits(parts[1]);
    if (t1.vowel && !t1.fricative && !t1.stop && t2.fricative && !t2.stop && !t2.affricate) {
      return { vowelPart: parts[0], fricativePart: parts[1], weight: 0.48 };
    }
    if (t2.vowel && !t2.fricative && !t2.stop && t1.fricative && !t1.stop && !t1.affricate) {
      return { vowelPart: parts[1], fricativePart: parts[0], weight: 0.48 };
    }
    return null;
  }
  const glyphs = Array.from(clean);
  const fricChars = glyphs.filter((ch) => Object.hasOwn(FRICATIVE_SUPERSCRIPT_MAP, ch));
  if (!fricChars.length) return null;
  const vowelPart = glyphs.filter((ch) => !Object.hasOwn(FRICATIVE_SUPERSCRIPT_MAP, ch)).join('').trim();
  if (!vowelPart) return null;
  const vt = phoneTraits(vowelPart);
  if (!vt.vowel) return null;
  return {
    vowelPart,
    fricativePart: FRICATIVE_SUPERSCRIPT_MAP[fricChars[fricChars.length - 1]],
    weight: 0.40,
  };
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
  '\u1dc6': '31',
  '\u1dc7': '53',
  '᷈': '342',
  '\u1dc9': '424',
};

export function stripIpaToneDiacritics(raw: string): string {
  const hasCedilla = raw.includes('ç');
  const protectedSrc = hasCedilla ? raw.replaceAll('ç', '\ue000') : raw;
  const stripped = [...protectedSrc.normalize('NFD')]
    .filter((mark) => !Object.hasOwn(toneSigns, mark))
    .join('');
  return (hasCedilla ? stripped.replaceAll('\ue000', 'ç') : stripped).normalize('NFC');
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

export type GlobalIntonationDirection = 'rise' | 'fall';

export interface ParsedIpaSuprasegmentals {
  /** Primary (`1`), secondary (`2`), or unstressed (`0`) */
  stress: 0 | 1 | 2;
  /** Upstep/downstep cumulative semitone offset (`ꜛ` +2.0 st, `ꜜ` -2.0 st) */
  stepOffsetSt: number;
  /** Global intonation contour initiated or marked on this syllable (`↗` rise / `↘` fall) */
  globalIntonation?: GlobalIntonationDirection;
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
  options?: { allowAsciiDigits?: boolean; isUnstressedEnglish?: boolean; allowImplicitChecked?: boolean },
): ParsedIpaSuprasegmentals {
  const trimmed = raw.trim().replace(/^[\[/]+|[\]/]+$/gu, '');
  const linkedAfter = trimmed.includes('‿');
  const stress: 0 | 1 | 2 = trimmed.includes('ˈ') ? 1 : trimmed.includes('ˌ') ? 2 : 0;

  let stepOffsetSt = 0;
  let globalIntonation: GlobalIntonationDirection | undefined;
  for (const ch of trimmed) {
    if (ch === 'ꜛ') stepOffsetSt += 2.0;
    else if (ch === 'ꜜ') stepOffsetSt -= 2.0;
    else if (ch === '↗') globalIntonation = 'rise';
    else if (ch === '↘') globalIntonation = 'fall';
  }

  // Extract trailing tone cluster including optional `⁻` sandhi, parenthesized sandhi,
  // and creaky/breathy phonation marks attached to Chao tone letters (e.g. `˨˩̰`, `˧˧(˦˥˦꜓꜓)`, `⁴¹⁻⁴⁴`, `˥꜔`)
  const tonePattern = options?.allowAsciiDigits
    ? /((?:[˩˨˧˦˥꜒꜓꜔꜕꜖][\u0330\u0324]*|[⁰¹²³⁴⁵1-5])+)?(?:⁻((?:[˩˨˧˦˥꜒꜓꜔꜕꜖][\u0330\u0324]*|[⁰¹²³⁴⁵1-5])+))?(?:\(((?:[˩˨˧˦˥꜒꜓꜔꜕꜖][\u0330\u0324]*|[⁰¹²³⁴⁵1-5])+)\))?$/u
    : /((?:[˩˨˧˦˥꜒꜓꜔꜕꜖][\u0330\u0324]*|[⁰¹²³⁴⁵])+)?(?:⁻((?:[˩˨˧˦˥꜒꜓꜔꜕꜖][\u0330\u0324]*|[⁰¹²³⁴⁵])+))?(?:\(((?:[˩˨˧˦˥꜒꜓꜔꜕꜖][\u0330\u0324]*|[⁰¹²³⁴⁵])+)\))?$/u;

  let citationTone: string | undefined;
  let sandhiTone: string | undefined;
  let citationNeutral = false;
  let sandhiNeutral = false;

  const cleanForTone = trimmed.replace(/[↗↘‿]+$/gu, '');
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
  const hasStopCoda = Boolean(
    lastTraits &&
      ((lastTraits.stop && lastTraits.unreleased) ||
        (phones.length >= 2 &&
          !lastTraits.vowel &&
          !lastTraits.affricate &&
          !lastTraits.aspirated &&
          ['p', 't', 'k', 'q', 'ʔ'].includes(lastTraits.base))),
  );
  const checked =
    options?.allowImplicitChecked === false
      ? false
      : options?.allowImplicitChecked === true
        ? hasStopCoda
        : Boolean(effectiveTone) && hasStopCoda;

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
    ...(globalIntonation ? { globalIntonation } : {}),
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
    globalIntonationStartSt?: number;
    globalIntonationEndSt?: number;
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
  const gStartSt = options.globalIntonationStartSt ?? 0;
  const gEndSt = options.globalIntonationEndSt ?? 0;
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
    const bStart = chaoLevelToSemitone(2.6, fRefHz, baseShiftSt + gStartSt, pitchRangeSt);
    const bEnd = chaoLevelToSemitone(2.6, fRefHz, baseShiftSt + gEndSt, pitchRangeSt);
    const slope = Math.max(-95, Math.min(95, (bEnd - bStart) / contourDurSec));
    return [
      ...prefixSpans(bStart),
      {
        id: `${sylId}_t0`,
        span_id: sylId,
        start_smp: contourStartSmp,
        end_smp: endSmp,
        voiced,
        candidates: {
          default: {
            m_st_per_s: Number(slope.toFixed(2)),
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
    const bStart = (options.stress === 0 ? -1.0 : 0) + baseShiftSt + gStartSt;
    const bEnd = (options.stress === 0 ? -1.0 : 0) + baseShiftSt + gEndSt;
    const baseSlope = options.stress === 1 ? -4.5 : 0;
    const gSlope = (gEndSt - gStartSt) / contourDurSec;
    const mSlope = Math.max(-95, Math.min(95, baseSlope + gSlope));
    return [
      ...prefixSpans(bStart),
      {
        id: `${sylId}_t0`,
        span_id: sylId,
        start_smp: contourStartSmp,
        end_smp: endSmp,
        voiced,
        candidates: {
          default: {
            m_st_per_s: Number(mSlope.toFixed(2)),
            b_end_st: Number(bEnd.toFixed(2)),
            lambda_per_s: 36,
            source: 'default',
          },
        },
      },
    ];
  }

  if (digits.length === 1 || (digits.length === 2 && digits[0] === digits[1])) {
    const bStart = chaoLevelToSemitone(digits[0], fRefHz, baseShiftSt + gStartSt, pitchRangeSt);
    const bEnd = chaoLevelToSemitone(digits[0], fRefHz, baseShiftSt + gEndSt, pitchRangeSt);
    const slope = Math.max(-95, Math.min(95, (bEnd - bStart) / contourDurSec));
    return [
      ...prefixSpans(bStart),
      {
        id: `${sylId}_t0`,
        span_id: sylId,
        start_smp: contourStartSmp,
        end_smp: endSmp,
        voiced,
        candidates: {
          default: {
            m_st_per_s: Number(slope.toFixed(2)),
            b_end_st: Number(bEnd.toFixed(2)),
            lambda_per_s: checked ? 50 : 46,
            source: 'default',
          },
        },
      },
    ];
  }

  if (digits.length === 2) {
    const stStart = chaoLevelToSemitone(digits[0], fRefHz, baseShiftSt + gStartSt, pitchRangeSt);
    const stEnd = chaoLevelToSemitone(digits[1], fRefHz, baseShiftSt + gEndSt, pitchRangeSt);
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
  const gMidSt = gStartSt + (gEndSt - gStartSt) * 0.45;
  const st0 = chaoLevelToSemitone(digits[0], fRefHz, baseShiftSt + gStartSt, pitchRangeSt);
  const st1 = chaoLevelToSemitone(digits[1], fRefHz, baseShiftSt + gMidSt, pitchRangeSt);
  const st2 = chaoLevelToSemitone(digits[digits.length - 1], fRefHz, baseShiftSt + gEndSt, pitchRangeSt);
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
