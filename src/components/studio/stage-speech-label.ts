/**
 * Adaptive stage label & scheme resolver for Figura Speech Poster mode.
 *
 * Determines the top editorial banner subtitle, short moon fallback title, and
 * spotlight-card scheme tag from:
 *   1. Explicit user selections (global dialect pack or in-text `【...】` directives)
 *   2. Rule-based G2P recognition (`ReadingRow.language` / `prosodyLangHint`)
 *   3. Utterance script & IPA structure fallback (also auto-corrects legacy clips
 *      that mistakenly stored a Mandarin standard such as `UntPhesoca · 宽式` on
 *      English, IPA, dialect, or other non-Mandarin content).
 */
import type { Clip, Syllable } from '@vocalcut/core';
import {
  HISTORICAL_CHINESE_SCHEMES,
  SINITIC_DIALECT_SCHEMES,
  looksLikeBareIpaToken,
  parseLanguageBracketTag,
  stripMandarinParenAnnotations,
  type BracketLanguageTag,
  type ProsodyLangHint,
  type ReadingRow,
} from '@vocalcut/g2p';
import { parseVoqsScopedText } from '@/data/voqs-parser';
import { t } from '@/i18n';
import {
  BUILTIN_FULL_CANTONESE_ID,
  BUILTIN_KOREAN_ID,
  directiveToBracketLanguageTag,
  findManagedDictionary,
  resolveBracketDirective,
  routedLanguageDictionaryId,
  routedLanguageDictionaryName,
  splitTextByDictionaryDirectives,
  type ResolvedBracketDirective,
} from '@/data/dictionary-registry';
import type { SpeechClipMeta, VocalSourceKind } from './nle-timeline';

export interface AdaptiveSpeechLabels {
  /** Short title for moon fallback when no explicit stage/project title is set. */
  shortTitle: string;
  /** Editorial header subtitle next to the VoxFigura pill. */
  bannerSubtitle: string;
  /** Compact scheme/language tag shown in the spotlight card alongside tone digits. */
  schemeTag: string;
  /** True only when a Mandarin reading standard (e.g. UntPhesoca 宽式) genuinely applies. */
  isMandarinStandardApplicable: boolean;
  /** Ordered domain labels that contributed to the resolved display. */
  detectedLabels: string[];
}

export interface SpeechLabelResolveContext {
  lyrics?: string;
  syllables?: readonly Syllable[];
  clipLang?: NonNullable<Clip['source']>['lang'];
  readingStandard?: string;
  transcription?: string;
  sourceKind?: VocalSourceKind;
  /** Explicit global dialect profile name (e.g. from `selectedDictionary`). */
  selectedDialectName?: string;
  /** Explicit global dialect profile ID (e.g. `dialect:*` / `yue`). */
  selectedDialectId?: string;
  /** Explicit global Sinitic / personal dialect dictionary ID (`selectedGlobalSiniticDictId`). */
  selectedGlobalSiniticDictId?: string;
  /** Explicit initial bracket directive carried into compilation. */
  initialDirective?: ResolvedBracketDirective | null;
  /** Rule-parsed G2P rows when available (e.g. inside Speech Synthesis before sending). */
  reviewRows?: readonly ReadingRow[];
  /** Override for current Mandarin scheme label (defaults to routed `zh` dictionary name). */
  mandarinSchemeLabel?: string;
}

const HAN_RE = /\p{Script=Han}/u;
const KANA_RE = /[\p{Script=Hiragana}\p{Script=Katakana}]/u;
const HANGUL_RE = /[\uac00-\ud7a3]/u;
const ARABIC_RE = /[\u0600-\u06ff\u0750-\u077f\u08a0-\u08ff]/u;
const LATIN_WORD_RE = /[A-Za-zÀ-ÖØ-öø-ÿ]{2,}/u;
const BRACKET_IPA_SEGMENT_RE = /^[\[［].*[\]］]$/u;
const BRACKET_IPA_ANY_RE = /[\[［][^\]］]+[\]］]/u;
const EXPLICIT_IPA_CHAR_RE = /[əɛɪʊɔɑɒæʌɜɐɘɵɤɯɨʉʏøœɶɲŋɳʈɖɟɡɢʔɸβθðʃʒʂʐçʝɣχʁħʕɦɬɮɹɻɰɾɽʙʀɫʟʎʋⱱʰʱʷʲˠˤ˞̚ʼˈˌːˑ˥˦˧˨˩꜒꜓꜔꜕꜖]/u;
const MANDARIN_STD_RE = /^(?:UntPhesoca(?:[宽严]|\s*[·•]\s*(?:[宽严]式|Broad|Narrow|簡略|精密))?|Standard Chinese(?:\s*\(Beijing\))?(?:严)?|北京官话(?:\s*[·•]\s*[宽严]式)?|北京官話(?:\s*[·•]\s*(?:簡略|精密))?|Beijing Mandarin(?:\s*[·•]\s*(?:Broad|Narrow))?|现代标准汉语|普通话标准)/iu;
const BUILTIN_ROUTED_GENERIC_IDS = new Set([
  'english',
  'japanese',
  'kana',
  BUILTIN_KOREAN_ID,
  BUILTIN_FULL_CANTONESE_ID,
]);

function stripParenNotes(name: string): string {
  return name.replace(/\s*[（(][^）)]*[）)]\s*$/u, '').trim();
}

function stripBannerSuffix(raw: string): string {
  return raw
    .trim()
    .replace(/\s*[·•]\s*(?:朗读声形|拟古声韵|声道重建|声形同步|Speech Figura|Vocal Tract Reconstruction|Sync|朗読声形|声道動的再構築|声形同期)\s*$/iu, '')
    .trim();
}

/** Normalize raw internal reading_standard IDs into human-facing labels. */
export function formatMandarinStandardLabel(standard: string): string {
  const s = standard.trim();
  if (!s) return t('studio.speech.mandarin');
  if (s === 'UntPhesoca宽') return t('studio.speech.untBroad');
  if (s === 'UntPhesoca严') return t('studio.speech.untNarrow');
  if (s === 'Standard Chinese (Beijing)') return t('studio.speech.beijingBroad');
  if (s === 'Standard Chinese (Beijing)严') return t('studio.speech.beijingNarrow');
  return stripParenNotes(s);
}

/** True when a label/subtitle names a Mandarin transcription standard (like UntPhesoca 宽式). */
export function isMandarinStandardLabel(label: string | undefined): boolean {
  if (!label) return false;
  const cleaned = stripBannerSuffix(label);
  if (!cleaned) return false;
  return MANDARIN_STD_RE.test(cleaned);
}

function defaultMandarinSchemeLabel(override?: string): string {
  if (override && override.trim()) return formatMandarinStandardLabel(override);
  const raw = routedLanguageDictionaryName('zh');
  return raw ? formatMandarinStandardLabel(raw) : t('studio.speech.mandarin');
}

function cleanDictionaryDisplayName(dictId: string | undefined): string | null {
  if (!dictId) return null;
  if (dictId === 'english') return t('studio.speech.english');
  if (dictId === 'japanese' || dictId === 'kana') return t('studio.speech.japanese');
  if (dictId === BUILTIN_KOREAN_ID) return t('studio.speech.korean');
  if (dictId === BUILTIN_FULL_CANTONESE_ID) return t('studio.speech.cantonese');
  if (dictId.startsWith('mandarin:')) {
    return formatMandarinStandardLabel(dictId.slice('mandarin:'.length));
  }
  const managed = findManagedDictionary(dictId);
  if (managed?.name) return stripParenNotes(managed.name);
  const hist = HISTORICAL_CHINESE_SCHEMES.find((s) => s.dictId === dictId || s.id === dictId);
  if (hist) return stripParenNotes(hist.name);
  const sinitic = SINITIC_DIALECT_SCHEMES.find((s) => s.dictId === dictId || s.id === dictId);
  if (sinitic) return stripParenNotes(sinitic.name);
  return null;
}

interface DomainBadge {
  key: string;
  label: string;
  shortLabel: string;
  isMandarin: boolean;
  isIpaOnly?: boolean;
}

function badgeForRoutedOrSystemTag(
  tag: BracketLanguageTag | ProsodyLangHint,
  mandarinLabel: string,
  dictionaryId?: string,
): DomainBadge | null {
  if (tag === 'auto') return null;
  if (tag === 'zh') {
    const label = dictionaryId && !BUILTIN_ROUTED_GENERIC_IDS.has(dictionaryId)
      ? (cleanDictionaryDisplayName(dictionaryId) ?? mandarinLabel)
      : mandarinLabel;
    const isMandarin = !dictionaryId || dictionaryId.startsWith('mandarin:') || isMandarinStandardLabel(label);
    return { key: `zh:${label}`, label, shortLabel: isMandarin ? t('studio.speech.mandarin') : label, isMandarin };
  }
  if (tag === 'en') {
    const custom = dictionaryId && dictionaryId !== 'english' ? cleanDictionaryDisplayName(dictionaryId) : null;
    const label = custom ?? t('studio.speech.english');
    return { key: `en:${label}`, label, shortLabel: label, isMandarin: false };
  }
  if (tag === 'ja') {
    const custom = dictionaryId && dictionaryId !== 'japanese' && dictionaryId !== 'kana'
      ? cleanDictionaryDisplayName(dictionaryId) : null;
    const label = custom ?? t('studio.speech.japanese');
    return { key: `ja:${label}`, label, shortLabel: label, isMandarin: false };
  }
  if (tag === 'ko') {
    const custom = dictionaryId && dictionaryId !== BUILTIN_KOREAN_ID
      ? cleanDictionaryDisplayName(dictionaryId) : null;
    const label = custom ?? t('studio.speech.korean');
    return { key: `ko:${label}`, label, shortLabel: label, isMandarin: false };
  }
  if (tag === 'yue') {
    const custom = dictionaryId && dictionaryId !== BUILTIN_FULL_CANTONESE_ID && dictionaryId !== 'yue'
      ? cleanDictionaryDisplayName(dictionaryId) : null;
    const label = custom ?? t('studio.speech.cantonese');
    return { key: `yue:${label}`, label, shortLabel: label, isMandarin: false };
  }
  if (tag === 'ltc') {
    const targetId = dictionaryId || routedLanguageDictionaryId('ltc');
    const label = cleanDictionaryDisplayName(targetId) ?? t('studio.speech.historical');
    return { key: `ltc:${label}`, label, shortLabel: label, isMandarin: false };
  }
  if (tag === 'es') return { key: 'es', label: t('studio.speech.spanish'), shortLabel: t('studio.speech.spanish'), isMandarin: false };
  if (tag === 'ar') return { key: 'ar', label: t('studio.speech.arabic'), shortLabel: t('studio.speech.arabic'), isMandarin: false };
  if (tag === 'fa') return { key: 'fa', label: t('studio.speech.persian'), shortLabel: t('studio.speech.persian'), isMandarin: false };
  if (tag === 'ipa') return { key: 'ipa', label: t('studio.speech.ipa'), shortLabel: t('studio.speech.ipa'), isMandarin: false, isIpaOnly: true };
  return null;
}

function badgeForDirective(
  directive: ResolvedBracketDirective,
  mandarinLabel: string,
): DomainBadge | null {
  if (directive.systemTag === 'auto') return null;

  // Explicit concrete dictionary (dialect, historical scheme, personal book, specific Mandarin std)
  if (directive.kind === 'dictionary' && directive.dictionaryId) {
    const dict = findManagedDictionary(directive.dictionaryId);
    const label = cleanDictionaryDisplayName(directive.dictionaryId) ?? stripParenNotes(directive.label);
    const isMandarin = dict?.kind === 'mandarin' || directive.dictionaryId.startsWith('mandarin:');
    return {
      key: `dict:${directive.dictionaryId}`,
      label,
      shortLabel: isMandarin ? t('studio.speech.mandarin') : label,
      isMandarin,
    };
  }

  // Routed language directive (`【英语】`, `【粤语】`, `【中古】`, `【汉语】`, ...)
  const tag = directive.routedLang ?? directive.systemTag ?? directiveToBracketLanguageTag(directive);
  if (tag) {
    return badgeForRoutedOrSystemTag(tag, mandarinLabel, directive.dictionaryId);
  }

  const fallback = stripParenNotes(directive.label);
  return fallback ? { key: `raw:${fallback}`, label: fallback, shortLabel: fallback, isMandarin: false } : null;
}

function hasSpeakableChars(text: string): boolean {
  const plain = parseVoqsScopedText(text).plainText
    .replace(/【[^【】]{1,24}】/gu, ' ')
    .trim();
  return /[\p{L}\p{N}]/u.test(plain);
}

function detectBadgesFromPlainSegment(
  segmentText: string,
  mandarinLabel: string,
): DomainBadge[] {
  const plain = parseVoqsScopedText(segmentText).plainText.trim();
  if (!plain) return [];

  const found: DomainBadge[] = [];
  const push = (badge: DomainBadge | null) => {
    if (!badge) return;
    if (!found.some((b) => b.key === badge.key)) found.push(badge);
  };

  // Separate explicit `[...]` IPA spans from outside text
  const hasBracketIpa = BRACKET_IPA_ANY_RE.test(plain);
  const outsideBracket = plain.replace(/[\[［][^\]］]*[\]］]/gu, ' ');
  const cleanedOutside = stripMandarinParenAnnotations(outsideBracket);

  if (hasBracketIpa) {
    push(badgeForRoutedOrSystemTag('ipa', mandarinLabel));
  }

  // Check outside-bracket tokens for bare IPA vs natural scripts
  const outsideTokens = cleanedOutside
    .split(/[\s,，、：:;；.!?。！？…()（）"“”‘’《》「」/\\|‖]+/u)
    .filter(Boolean);

  let hasBareIpa = false;
  let hasNonIpaLatin = false;
  for (const tok of outsideTokens) {
    if (HAN_RE.test(tok) || KANA_RE.test(tok) || HANGUL_RE.test(tok) || ARABIC_RE.test(tok)) continue;
    if (EXPLICIT_IPA_CHAR_RE.test(tok) || looksLikeBareIpaToken(tok)) {
      hasBareIpa = true;
    } else if (LATIN_WORD_RE.test(tok) || /^[A-Za-z]$/u.test(tok)) {
      hasNonIpaLatin = true;
    }
  }

  const hasHan = HAN_RE.test(cleanedOutside);
  const hasKana = KANA_RE.test(cleanedOutside);
  const hasHangul = HANGUL_RE.test(cleanedOutside);
  const hasArabic = ARABIC_RE.test(cleanedOutside);

  if (hasHangul) push(badgeForRoutedOrSystemTag('ko', mandarinLabel, routedLanguageDictionaryId('ko')));
  if (hasKana) {
    push(badgeForRoutedOrSystemTag('ja', mandarinLabel, routedLanguageDictionaryId('ja')));
  } else if (hasHan) {
    push(badgeForRoutedOrSystemTag('zh', mandarinLabel, routedLanguageDictionaryId('zh')));
  }
  if (hasArabic) push(badgeForRoutedOrSystemTag('ar', mandarinLabel));
  if (hasNonIpaLatin) push(badgeForRoutedOrSystemTag('en', mandarinLabel, routedLanguageDictionaryId('en')));
  if (hasBareIpa) push(badgeForRoutedOrSystemTag('ipa', mandarinLabel));

  return found;
}

function detectBadgesFromSyllables(
  syllables: readonly Syllable[],
  mandarinLabel: string,
): DomainBadge[] {
  const valid = syllables.filter((s) => {
    const t = (s.text ?? '').trim();
    if (/^(?:sp|sil|<sil>|pause)$/i.test(t)) return false;
    return Boolean(t || s.segments?.some((seg) => seg.role !== 'rest' && seg.ipa.trim()));
  });
  if (!valid.length) return [];

  const found: DomainBadge[] = [];
  const push = (badge: DomainBadge | null) => {
    if (!badge) return;
    if (!found.some((b) => b.key === badge.key)) found.push(badge);
  };

  let allBracketedOrIpa = true;
  let hasHan = false;
  let hasKana = false;
  let hasHangul = false;
  let hasArabic = false;
  let hasLatinWord = false;
  let hasAnyIpaToken = false;

  for (const syl of valid) {
    const text = (syl.text ?? '').trim();
    if (!text) {
      hasAnyIpaToken = true;
      continue;
    }
    if (BRACKET_IPA_SEGMENT_RE.test(text)) {
      hasAnyIpaToken = true;
      continue;
    }
    if (EXPLICIT_IPA_CHAR_RE.test(text) || looksLikeBareIpaToken(text)) {
      hasAnyIpaToken = true;
      continue;
    }
    allBracketedOrIpa = false;
    if (HAN_RE.test(text)) hasHan = true;
    if (KANA_RE.test(text)) hasKana = true;
    if (HANGUL_RE.test(text)) hasHangul = true;
    if (ARABIC_RE.test(text)) hasArabic = true;
    if (LATIN_WORD_RE.test(text) || /^[A-Za-z][A-Za-z'’-]*$/u.test(text)) hasLatinWord = true;
  }

  if (allBracketedOrIpa && hasAnyIpaToken) {
    return [badgeForRoutedOrSystemTag('ipa', mandarinLabel)!];
  }
  if (hasHangul) push(badgeForRoutedOrSystemTag('ko', mandarinLabel, routedLanguageDictionaryId('ko')));
  if (hasKana) {
    push(badgeForRoutedOrSystemTag('ja', mandarinLabel, routedLanguageDictionaryId('ja')));
  } else if (hasHan) {
    push(badgeForRoutedOrSystemTag('zh', mandarinLabel, routedLanguageDictionaryId('zh')));
  }
  if (hasArabic) push(badgeForRoutedOrSystemTag('ar', mandarinLabel));
  if (hasLatinWord) push(badgeForRoutedOrSystemTag('en', mandarinLabel, routedLanguageDictionaryId('en')));
  if (hasAnyIpaToken) push(badgeForRoutedOrSystemTag('ipa', mandarinLabel));

  return found;
}

function detectBadgesFromReviewRows(
  rows: readonly ReadingRow[],
  mandarinLabel: string,
): DomainBadge[] {
  const found: DomainBadge[] = [];
  const push = (badge: DomainBadge | null) => {
    if (!badge) return;
    if (!found.some((b) => b.key === badge.key)) found.push(badge);
  };

  for (const row of rows) {
    if (row.prosodyLangHint === 'ar') {
      push(badgeForRoutedOrSystemTag('ar', mandarinLabel));
      continue;
    }
    if (row.prosodyLangHint === 'fa') {
      push(badgeForRoutedOrSystemTag('fa', mandarinLabel));
      continue;
    }
    const lang = row.language;
    if (!lang) continue;
    if (lang === 'zh') {
      // Only treat as Mandarin if the token genuinely has Han characters
      if (HAN_RE.test(row.word)) {
        push(badgeForRoutedOrSystemTag('zh', mandarinLabel, routedLanguageDictionaryId('zh')));
      }
      continue;
    }
    if (lang === 'en') push(badgeForRoutedOrSystemTag('en', mandarinLabel, routedLanguageDictionaryId('en')));
    else if (lang === 'ja') push(badgeForRoutedOrSystemTag('ja', mandarinLabel, routedLanguageDictionaryId('ja')));
    else if (lang === 'ko') push(badgeForRoutedOrSystemTag('ko', mandarinLabel, routedLanguageDictionaryId('ko')));
    else if (lang === 'yue') push(badgeForRoutedOrSystemTag('yue', mandarinLabel, routedLanguageDictionaryId('yue')));
    else if (lang === 'ltc') push(badgeForRoutedOrSystemTag('ltc', mandarinLabel, routedLanguageDictionaryId('ltc')));
    else if (lang === 'es') push(badgeForRoutedOrSystemTag('es', mandarinLabel));
    else if (lang === 'ipa') push(badgeForRoutedOrSystemTag('ipa', mandarinLabel));
  }

  return found;
}

function composeAdaptiveLabels(
  badges: readonly DomainBadge[],
  sourceKind?: VocalSourceKind,
): AdaptiveSpeechLabels {
  const unique: DomainBadge[] = [];
  for (const b of badges) {
    if (!unique.some((x) => x.label === b.label)) unique.push(b);
  }

  const modeSuffix = sourceKind === 'audio-reconstruct' ? t('studio.speech.modeReconstruct') : t('studio.speech.modeSpeech');

  if (unique.length === 0) {
    if (sourceKind === 'audio-reconstruct') {
      return {
        shortTitle: t('studio.speech.modeReconstruct'),
        bannerSubtitle: t('studio.speech.reconstructBanner'),
        schemeTag: t('studio.speech.modeReconstruct'),
        isMandarinStandardApplicable: false,
        detectedLabels: [],
      };
    }
    return {
      shortTitle: '',
      bannerSubtitle: '',
      schemeTag: t('studio.speech.charReading'),
      isMandarinStandardApplicable: false,
      detectedLabels: [],
    };
  }

  if (unique.length === 1) {
    const only = unique[0];
    if (only.isIpaOnly) {
      return {
        shortTitle: t('studio.speech.ipa'),
        bannerSubtitle: sourceKind === 'audio-reconstruct' ? t('studio.speech.ipaBannerReconstruct') : t('studio.speech.ipaBanner'),
        schemeTag: t('studio.speech.ipaBanner'),
        isMandarinStandardApplicable: false,
        detectedLabels: [only.label],
      };
    }
    return {
      shortTitle: only.isMandarin ? only.label : only.shortLabel,
      bannerSubtitle: `${only.label} · ${modeSuffix}`,
      schemeTag: only.label,
      isMandarinStandardApplicable: only.isMandarin,
      detectedLabels: [only.label],
    };
  }

  // Multi-language / multi-scheme mixed utterance: never force a Mandarin-only standard name
  const displayParts = unique.map((b) => (b.isMandarin ? t('studio.speech.mandarin') : b.isIpaOnly ? 'IPA' : b.shortLabel));
  const dedupedParts = [...new Set(displayParts)];
  const joined = dedupedParts.length <= 2
    ? dedupedParts.join(' / ')
    : t('studio.speech.moreSuffix', { parts: dedupedParts.slice(0, 2).join(' / ') });

  return {
    shortTitle: joined,
    bannerSubtitle: `${joined} · ${modeSuffix}`,
    schemeTag: joined,
    isMandarinStandardApplicable: false,
    detectedLabels: dedupedParts,
  };
}

function resolveNonMandarinTranscriptionBadge(
  standardOrId: string | undefined,
): DomainBadge | null {
  if (!standardOrId) return null;
  const raw = standardOrId.trim();
  if (!raw || raw === 'jianpu-arranger' || isMandarinStandardLabel(raw)) return null;
  if (raw.startsWith('mandarin:')) return null;
  const clean = cleanDictionaryDisplayName(raw);
  if (clean && !isMandarinStandardLabel(clean)) {
    return { key: `trans:${raw}`, label: clean, shortLabel: clean, isMandarin: false };
  }
  if (raw === 'yue') return { key: 'yue', label: t('studio.speech.cantonese'), shortLabel: t('studio.speech.cantonese'), isMandarin: false };
  if (raw.startsWith('dialect:')) {
    const managed = findManagedDictionary(raw);
    const name = managed?.name ? stripParenNotes(managed.name) : t('studio.speech.dialect');
    return { key: `trans:${raw}`, label: name, shortLabel: name, isMandarin: false };
  }
  return null;
}

/**
 * Derive adaptive speech poster labels from full synthesis or clip context.
 * Prioritizes explicit directives & active dialect packs, then rule-based recognition,
 * and ensures Mandarin transcription standards (e.g. `UntPhesoca · 宽式`) only appear
 * for genuinely Mandarin Hanzi utterances.
 */
export function resolveSpeechLabelsFromContext(ctx: SpeechLabelResolveContext): AdaptiveSpeechLabels {
  const mandarinLabel = defaultMandarinSchemeLabel(ctx.mandarinSchemeLabel);
  const lyrics = (ctx.lyrics ?? '').trim();
  const syllables = ctx.syllables ?? [];

  // 1. Standalone dialect pack explicitly compiled this clip (`compileDialectToTrack`)
  const plainTrimmed = lyrics ? parseVoqsScopedText(lyrics).plainText.trim() : '';
  const isPureBracketedIpa = Boolean(
    plainTrimmed
    && BRACKET_IPA_ANY_RE.test(plainTrimmed)
    && !plainTrimmed.replace(/[\[［][^\]］]*[\]］]/gu, '').replace(/[\s\p{P}]+/gu, ''),
  );
  if (
    ctx.selectedDialectName
    && !isPureBracketedIpa
    && (!lyrics || !splitTextByDictionaryDirectives(plainTrimmed).hasDirective)
  ) {
    const name = stripParenNotes(ctx.selectedDialectName);
    if (name) {
      return composeAdaptiveLabels([{ key: `dialect:${name}`, label: name, shortLabel: name, isMandarin: false }], ctx.sourceKind);
    }
  }

  // 2. Analyze explicit `【...】` directives in lyrics (together with any active global Sinitic directive)
  const badges: DomainBadge[] = [];
  const pushBadge = (b: DomainBadge | null) => {
    if (!b) return;
    if (!badges.some((existing) => existing.key === b.key)) badges.push(b);
  };

  let initialDir: ResolvedBracketDirective | null = ctx.initialDirective ?? null;
  if (!initialDir && ctx.selectedGlobalSiniticDictId) {
    const name = cleanDictionaryDisplayName(ctx.selectedGlobalSiniticDictId);
    if (name) {
      initialDir = {
        rawTag: '',
        label: name,
        kind: 'dictionary',
        dictionaryId: ctx.selectedGlobalSiniticDictId,
      };
    }
  }

  if (lyrics) {
    const plainLyrics = parseVoqsScopedText(lyrics).plainText;
    const split = splitTextByDictionaryDirectives(plainLyrics, initialDir);
    const activeSegments = split.segments.filter((seg) => hasSpeakableChars(seg.text));
    const hasExplicitInTextDirective = split.hasDirective;

    if (hasExplicitInTextDirective && activeSegments.length > 0) {
      for (const seg of activeSegments) {
        if (seg.directive) {
          // If an explicit dictionary/dialect directive is active, verify whether the segment is
          // actually pure `[...]` IPA (which bypasses the dictionary).
          const segPlain = parseVoqsScopedText(seg.text).plainText.trim();
          const outsideBracket = segPlain.replace(/[\[［][^\]］]*[\]］]/gu, '').replace(/[\s\p{P}]+/gu, '');
          if (BRACKET_IPA_ANY_RE.test(segPlain) && !outsideBracket) {
            pushBadge(badgeForRoutedOrSystemTag('ipa', mandarinLabel));
          } else {
            pushBadge(badgeForDirective(seg.directive, mandarinLabel));
          }
        } else {
          for (const b of detectBadgesFromPlainSegment(seg.text, mandarinLabel)) pushBadge(b);
        }
      }
      if (badges.length > 0) return composeAdaptiveLabels(badges, ctx.sourceKind);
    }

    // Also inspect unrecognized `【...】` tags via core `parseLanguageBracketTag` in case custom alias table missed them
    const rawTagMatches = [...plainLyrics.matchAll(/【([^【】]{1,24})】/gu)];
    if (rawTagMatches.length > 0 && !hasExplicitInTextDirective) {
      for (const m of rawTagMatches) {
        const direct = resolveBracketDirective(m[0]);
        if (direct) {
          pushBadge(badgeForDirective(direct, mandarinLabel));
          continue;
        }
        const coreTag = parseLanguageBracketTag(m[0]);
        if (coreTag) pushBadge(badgeForRoutedOrSystemTag(coreTag, mandarinLabel));
      }
      if (badges.length > 0) return composeAdaptiveLabels(badges, ctx.sourceKind);
    }

    // Global Sinitic / dialect pack applies only when the text actually contains Han characters
    if (initialDir && HAN_RE.test(plainLyrics)) {
      const nonHanBadges = detectBadgesFromPlainSegment(plainLyrics, mandarinLabel).filter((b) => !b.isMandarin);
      pushBadge(badgeForDirective(initialDir, mandarinLabel));
      for (const b of nonHanBadges) pushBadge(b);
      if (badges.length > 0) return composeAdaptiveLabels(badges, ctx.sourceKind);
    }
  }

  // 3. Explicit non-Mandarin transcription / reading_standard recorded on clip.source (e.g. saved dialect clip)
  const nonMandarinTrans = resolveNonMandarinTranscriptionBadge(ctx.readingStandard)
    ?? resolveNonMandarinTranscriptionBadge(ctx.transcription);
  if (nonMandarinTrans) {
    // Only apply if there are Han chars or if lyrics doesn't look purely like bracketed IPA / English
    const lyricCheck = lyrics ? detectBadgesFromPlainSegment(lyrics, mandarinLabel) : [];
    const pureForeignOrIpa = lyricCheck.length > 0 && lyricCheck.every((b) => !b.isMandarin);
    if (!pureForeignOrIpa || !lyrics) {
      return composeAdaptiveLabels([nonMandarinTrans], ctx.sourceKind);
    }
  }

  // 4. Rule-based G2P recognition (`reviewRows`), when supplied by the active editor
  if (ctx.reviewRows && ctx.reviewRows.length > 0) {
    const rowBadges = detectBadgesFromReviewRows(ctx.reviewRows, mandarinLabel);
    if (rowBadges.length > 0) return composeAdaptiveLabels(rowBadges, ctx.sourceKind);
  }

  // 5. Rule-based script & IPA analysis of lyrics / compiled syllables
  if (lyrics) {
    const lyricBadges = detectBadgesFromPlainSegment(lyrics, mandarinLabel);
    if (lyricBadges.length > 0) return composeAdaptiveLabels(lyricBadges, ctx.sourceKind);
  }

  if (syllables.length > 0) {
    const sylBadges = detectBadgesFromSyllables(syllables, mandarinLabel);
    if (sylBadges.length > 0) return composeAdaptiveLabels(sylBadges, ctx.sourceKind);
  }

  // 6. Explicit clip.source.lang fallback
  if (ctx.clipLang === 'en') {
    return composeAdaptiveLabels([badgeForRoutedOrSystemTag('en', mandarinLabel, routedLanguageDictionaryId('en'))!], ctx.sourceKind);
  }
  if (ctx.clipLang === 'ja') {
    return composeAdaptiveLabels([badgeForRoutedOrSystemTag('ja', mandarinLabel, routedLanguageDictionaryId('ja'))!], ctx.sourceKind);
  }
  if (ctx.clipLang === 'ipa') {
    return composeAdaptiveLabels([badgeForRoutedOrSystemTag('ipa', mandarinLabel)!], ctx.sourceKind);
  }
  if (ctx.clipLang === 'cmn') {
    return composeAdaptiveLabels([badgeForRoutedOrSystemTag('zh', mandarinLabel, routedLanguageDictionaryId('zh'))!], ctx.sourceKind);
  }

  return composeAdaptiveLabels([], ctx.sourceKind);
}

/**
 * Resolve the display labels for a stage clip during Figura rendering.
 * Preserves explicit non-Mandarin `speechMeta` (e.g. custom dialect/historical labels),
 * while automatically replacing mismatched Mandarin standard labels (such as `UntPhesoca · 宽式`)
 * on non-Mandarin / English / IPA / dialect clips.
 */
export function resolveStageSpeechDisplay(
  phrase: Clip | undefined,
  clip?: { speechMeta?: SpeechClipMeta; label?: string; sourceKind?: VocalSourceKind },
): AdaptiveSpeechLabels {
  const syllables = phrase
    ? phrase.syllable_order
      .map((id) => phrase.syllables[id])
      .filter((s): s is Syllable => Boolean(s))
    : [];

  const adaptive = resolveSpeechLabelsFromContext({
    lyrics: phrase?.source?.lyrics,
    syllables,
    clipLang: phrase?.source?.lang,
    readingStandard: phrase?.source?.reading_standard,
    transcription: phrase?.source?.transcription,
    sourceKind: clip?.sourceKind,
    mandarinSchemeLabel:
      phrase?.source?.reading_standard && isMandarinStandardLabel(phrase.source.reading_standard)
        ? phrase.source.reading_standard
        : phrase?.source?.transcription && isMandarinStandardLabel(phrase.source.transcription)
          ? phrase.source.transcription
          : undefined,
  });

  const metaSubtitle = (clip?.speechMeta?.subtitle ?? '').trim();
  const metaTitle = (clip?.speechMeta?.title ?? '').trim();

  // Keep explicit speechMeta when it is NOT a mismatched Mandarin standard label
  const metaLooksMandarin = isMandarinStandardLabel(metaSubtitle) || isMandarinStandardLabel(metaTitle);
  if ((metaSubtitle || metaTitle) && (!metaLooksMandarin || adaptive.isMandarinStandardApplicable)) {
    const resolvedSubtitle = metaSubtitle || metaTitle;
    const resolvedScheme = metaTitle || stripBannerSuffix(metaSubtitle) || adaptive.schemeTag;
    const resolvedShort = metaTitle || stripBannerSuffix(metaSubtitle) || adaptive.shortTitle;
    return {
      shortTitle: resolvedShort,
      bannerSubtitle: resolvedSubtitle,
      schemeTag: resolvedScheme,
      isMandarinStandardApplicable: adaptive.isMandarinStandardApplicable,
      detectedLabels: adaptive.detectedLabels,
    };
  }

  return adaptive;
}
