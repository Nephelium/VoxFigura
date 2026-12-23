import {
  englishAbbreviationEnd,
  hasExtIpaPause,
  looksLikeBareIpaToken,
  matchExtIpaPauseAt,
  stripMandarinParenAnnotations,
} from '@vocalcut/g2p';
import { MAX_SEQUENCE_SECONDS, SAMPLE_RATE_HZ, msToSamples, type Clip } from '@vocalcut/core';

export type SentenceLanguage = 'zh' | 'en' | 'ja' | 'zh_en' | 'rule';

export interface SentenceChunk {
  text: string;
  language: SentenceLanguage;
  trailingPauseMs: number;
}

export interface SentenceSynthesisWindow {
  startSmp: number;
  endSmp: number;
}

export interface SynthesisWindowSlice {
  startSmp: number;
  endSmp: number;
  coreStartSmp: number;
  coreEndSmp: number;
}

const FRAME_50HZ_SMP = 960; // 20 ms @ 48 kHz
const SENTENCE_END_PUNCT_RE = /^[。！？!?.…]+$/u;
const SENTENCE_TRAIL_CLOSERS = new Set(Array.from('”’"\'」』》）)]'));
const INITIALISM_PREFIX_RE = /(?:^|[\s(（"“'‘])(?:[A-Za-z]\.){1,}[A-Za-z]$/u;
const SINGLE_CAP_INITIAL_RE = /(?:^|[\s(（"“'‘])[A-Z]$/u;
const EXPLICIT_IPA_MARK_RE = /[⁰¹²³⁴⁵˥˦˧˨˩꜒꜓꜔꜕꜖‿ꜛꜜ↗↘|‖]/u;
const SPEAKABLE_RE = /[\p{L}\p{N}]/u;

function nextNonSpaceChar(text: string, fromIndex: number): string {
  for (let i = fromIndex; i < text.length; i++) {
    const ch = text[i];
    if (!/\s/u.test(ch)) return ch;
  }
  return '';
}

function shouldSplitAsciiDot(text: string, dotIndex: number, fragmentSoFar: string): boolean {
  const prev = dotIndex > 0 ? text[dotIndex - 1] : '';
  const next = dotIndex + 1 < text.length ? text[dotIndex + 1] : '';

  // Decimals / versions like 3.14 or v2.0
  if (/\d/u.test(prev) && /\d/u.test(next)) return false;

  // Embedded dot directly inside identifier, initialism, or bare IPA syllable boundary
  // (e.g. `U.S.A.`, `foo.bar`, `pʰa.ɕi`, `ˈnɔ.ˈməl`, `pʰa.ꜛtʰa`, `a.ə`) -> keep in the same sentence (0 ms syllable break).
  if (!/(?:\p{Script=Han}|[\uac00-\ud7a3])/u.test(next) && /[\p{L}\p{N}\p{M}ˈˌꜛꜜ↗↘ʰʱʷʲˠˤ˞̚ʼⁿˡ]/u.test(next)) return false;

  // Ellipsis `...` at top level acts as a real pause boundary.
  if (next === '.' || prev === '.') return true;

  const afterSpace = nextNonSpaceChar(text, dotIndex + 1);
  if (!afterSpace) return true;

  // Common title / academic abbreviations: `Mr. Smith`, `Dr. Lee`, `Fig. 2`
  if (englishAbbreviationEnd.test(fragmentSoFar) && /[\p{L}\p{N}]/u.test(afterSpace)) {
    return false;
  }

  // Multi-dot initialism like `U.S.A. yesterday.` when followed by lowercase/digit
  if (INITIALISM_PREFIX_RE.test(fragmentSoFar) && /[a-z0-9]/u.test(afterSpace)) {
    return false;
  }

  // Single uppercase initial like `J. K. Rowling`
  if (SINGLE_CAP_INITIAL_RE.test(fragmentSoFar) && /[A-Z]/u.test(afterSpace)) {
    return false;
  }

  return true;
}

/**
 * Split user input into sentence-level chunks at top-level sentence-ending punctuation
 * (`。`, `！`, `？`, `…`, `.`, `!`, `?`, and newlines), while keeping `[...]` IPA spans,
 * `{...}` VoQS spans, decimals (`3.14`), and abbreviations (`Mr. Smith`, `U.S.A.`) intact.
 */
export function splitTextIntoSentences(rawText: string): SentenceChunk[] {
  const trimmed = rawText.trim();
  if (!trimmed) return [];

  const rawParts: string[] = [];
  let bracketDepth = 0;
  let braceDepth = 0;
  let buf = '';

  let i = 0;
  while (i < trimmed.length) {
    const ch = trimmed[i];

    if (ch === '[' || ch === '［') {
      bracketDepth++;
      buf += ch;
      i++;
      continue;
    }
    if ((ch === ']' || ch === '］') && bracketDepth > 0) {
      bracketDepth--;
      buf += ch;
      i++;
      continue;
    }
    if (ch === '{') {
      braceDepth++;
      buf += ch;
      i++;
      continue;
    }
    if (ch === '}' && braceDepth > 0) {
      braceDepth--;
      buf += ch;
      i++;
      continue;
    }

    if (bracketDepth === 0 && braceDepth === 0) {
      if (ch === '(' || ch === '（') {
        const extMatch = matchExtIpaPauseAt(trimmed, i);
        if (extMatch) {
          buf += extMatch;
          i += extMatch.length;
          continue;
        }
      }
      if (ch === '\r' || ch === '\n') {
        if (buf.trim()) rawParts.push(buf.trim());
        buf = '';
        while (i < trimmed.length && (trimmed[i] === '\r' || trimmed[i] === '\n')) i++;
        continue;
      }

      const isTerminator =
        ch === '。' ||
        ch === '！' ||
        ch === '？' ||
        ch === '…' ||
        ch === '!' ||
        ch === '?' ||
        (ch === '.' && shouldSplitAsciiDot(trimmed, i, buf));

      if (isTerminator) {
        buf += ch;
        i++;
        // Consume clustered sentence terminators (e.g. `……`, `？！`, `...`)
        while (i < trimmed.length && SENTENCE_END_PUNCT_RE.test(trimmed[i])) {
          buf += trimmed[i++];
        }
        // Attach immediately adjacent closing quotation marks / parentheses to the ending sentence
        while (i < trimmed.length && SENTENCE_TRAIL_CLOSERS.has(trimmed[i])) {
          buf += trimmed[i++];
        }
        if (buf.trim()) rawParts.push(buf.trim());
        buf = '';
        continue;
      }
    }

    buf += ch;
    i++;
  }

  if (buf.trim()) rawParts.push(buf.trim());

  const speakable = rawParts.filter((part) => SPEAKABLE_RE.test(part));
  const finalTexts = speakable.length > 0 ? speakable : [trimmed];

  return finalTexts.map((text, idx) => ({
    text,
    language: classifySentenceLanguage(text),
    trailingPauseMs: idx + 1 < finalTexts.length ? 350 : 0,
  }));
}

/**
 * Determine the dominant language / compilation path for a single sentence chunk.
 */
export function classifySentenceLanguage(sentence: string): SentenceLanguage {
  if (
    sentence.includes('[') ||
    sentence.includes('［') ||
    sentence.includes('{') ||
    /【[^【】]{1,24}】/u.test(sentence)
  ) {
    return 'rule';
  }

  // Strip valid inline Japanese pitch-accent annotations (`(0)`/`(1)`/`(LHH)`/`(H↘L)`, `あꜜめ`, `はし↘`)
  // before checking IPA/Latin tokens so accented Japanese routes cleanly to `analyzeJapaneseAccent`.
  const jaInlineCleaned = sentence.replace(
    /(?<=[\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Han}ー])(?:\((?:\d+|[lLhH↘↓\\＼]+)\)|[\\＼↘ꜜ↓]+)/gu,
    '',
  );
  if (
    jaInlineCleaned !== sentence &&
    /[\p{Script=Hiragana}\p{Script=Katakana}]/u.test(jaInlineCleaned) &&
    !/\p{Script=Latin}/u.test(jaInlineCleaned) &&
    !EXPLICIT_IPA_MARK_RE.test(jaInlineCleaned)
  ) {
    return 'ja';
  }

  if (EXPLICIT_IPA_MARK_RE.test(sentence) || hasExtIpaPause(sentence)) {
    return 'rule';
  }

  // Strip valid inline Hanzi reading/tone annotations like `不（bu2）` / `行(háng)` before language detection
  const cleaned = stripMandarinParenAnnotations(sentence);

  const tokens = cleaned
    .split(/[\s,，、：:;；.!?。！？…()（）"“”‘’《》「」]+/u)
    .filter(Boolean);
  if (tokens.some((tok) => looksLikeBareIpaToken(tok))) {
    return 'rule';
  }

  const hasKana = /[\p{Script=Hiragana}\p{Script=Katakana}]/u.test(cleaned);
  const hasHangul = /[\uac00-\ud7a3]/u.test(cleaned);
  const hasHan = /\p{Script=Han}/u.test(cleaned);
  const hasLatin = /\p{Script=Latin}/u.test(cleaned);

  if (hasHangul) return 'rule';
  if (hasKana && !hasLatin) return 'ja';
  if (hasHan && !hasKana && !hasLatin) return 'zh';
  if (hasLatin && !hasHan && !hasKana) return 'en';
  if (hasHan && hasLatin && !hasKana) return 'zh_en';
  return 'rule';
}

const SENTENCE_ID_PREFIX_RE = /^s(\d+)_/u;

/**
 * Partition `[fromSmp, toSmp)` of a multi-sentence clip at silence boundaries between
 * consecutive `s<n>_*` sentence groups so each sentence can be synthesized with an
 * independent vocal tract state and stitched sample-accurately onto the unified timeline.
 */
export function partitionClipSentenceWindows(
  clip: Pick<Clip, 'start_smp' | 'end_smp' | 'syllable_order' | 'syllables'>,
  fromSmp?: number,
  toSmp?: number,
): SentenceSynthesisWindow[] {
  const start = Math.max(clip.start_smp, fromSmp ?? clip.start_smp);
  const end = Math.min(clip.end_smp, toSmp ?? clip.end_smp);
  if (end <= start) return [];

  interface SentenceSpan {
    tag: string;
    startSmp: number;
    endSmp: number;
  }

  const groups: SentenceSpan[] = [];
  for (const id of clip.syllable_order) {
    const syl = clip.syllables[id];
    if (!syl) continue;
    const match = SENTENCE_ID_PREFIX_RE.exec(id);
    if (!match) continue;
    const tag = match[1];
    const last = groups[groups.length - 1];
    if (last && last.tag === tag) {
      last.startSmp = Math.min(last.startSmp, syl.start_smp);
      last.endSmp = Math.max(last.endSmp, syl.end_smp);
    } else {
      groups.push({ tag, startSmp: syl.start_smp, endSmp: syl.end_smp });
    }
  }

  const overlapping = groups.filter((g) => g.endSmp > start && g.startSmp < end);
  if (overlapping.length <= 1) {
    return [{ startSmp: start, endSmp: end }];
  }

  // Merge adjacent sentence groups whose pause gap is < 40 ms so we never slice inside speech.
  const merged: SentenceSpan[] = [{ ...overlapping[0] }];
  const minGapSmp = msToSamples(40);
  for (let i = 1; i < overlapping.length; i++) {
    const prev = merged[merged.length - 1];
    const cur = overlapping[i];
    if (cur.startSmp - prev.endSmp < minGapSmp) {
      prev.endSmp = Math.max(prev.endSmp, cur.endSmp);
    } else {
      merged.push({ ...cur });
    }
  }

  if (merged.length <= 1) {
    return [{ startSmp: start, endSmp: end }];
  }

  const windows: SentenceSynthesisWindow[] = [];
  let winStart = start;
  for (let i = 0; i < merged.length - 1; i++) {
    const gapLo = Math.max(winStart + 1, merged[i].endSmp);
    const gapHi = Math.min(end - 1, merged[i + 1].startSmp);
    let cutSmp: number;
    if (gapHi <= gapLo) {
      cutSmp = Math.max(winStart + 1, Math.min(end - 1, Math.round((gapLo + gapHi) / 2)));
    } else {
      const mid = Math.round((gapLo + gapHi) / 2);
      const snapped = Math.round(mid / FRAME_50HZ_SMP) * FRAME_50HZ_SMP;
      cutSmp =
        snapped >= gapLo + FRAME_50HZ_SMP / 2 && snapped <= gapHi - FRAME_50HZ_SMP / 2
          ? snapped
          : mid;
    }
    if (cutSmp > winStart && cutSmp < end) {
      windows.push({ startSmp: winStart, endSmp: cutSmp });
      winStart = cutSmp;
    }
  }
  windows.push({ startSmp: winStart, endSmp: end });
  return windows;
}

const DEFAULT_MAX_WINDOW_SMP = MAX_SEQUENCE_SECONDS * SAMPLE_RATE_HZ;
const SUBWINDOW_OVERLAP_SMP = msToSamples(120); // 5760 smp = 24 frames @ 200 Hz = 6 frames @ 50 Hz
const SILENCE_CUT_MIN_GAP_SMP = msToSamples(95);

function subdivideSpanToMaxWindow(
  clip: Pick<Clip, 'start_smp' | 'end_smp' | 'syllable_order' | 'syllables'>,
  spanStart: number,
  spanEnd: number,
  maxWindowSmp: number,
): SynthesisWindowSlice[] {
  if (spanEnd <= spanStart) return [];
  if (spanEnd - spanStart <= maxWindowSmp) {
    return [{ startSmp: spanStart, endSmp: spanEnd, coreStartSmp: spanStart, coreEndSmp: spanEnd }];
  }

  const syllables = clip.syllable_order
    .map((id) => clip.syllables[id])
    .filter((s): s is NonNullable<typeof s> => Boolean(s && s.end_smp > spanStart && s.start_smp < spanEnd))
    .sort((a, b) => a.start_smp - b.start_smp);

  const out: SynthesisWindowSlice[] = [];
  let coreStart = spanStart;
  let prevWasCleanGap = true;

  while (coreStart < spanEnd) {
    const startSmp =
      coreStart === spanStart || prevWasCleanGap
        ? coreStart
        : Math.max(spanStart, coreStart - SUBWINDOW_OVERLAP_SMP);
    const remaining = spanEnd - startSmp;
    if (remaining <= maxWindowSmp) {
      out.push({ startSmp, endSmp: spanEnd, coreStartSmp: coreStart, coreEndSmp: spanEnd });
      break;
    }

    const latestClean = startSmp + maxWindowSmp;
    const latestOverlap = startSmp + maxWindowSmp - SUBWINDOW_OVERLAP_SMP;
    const lookback = Math.min(12 * SAMPLE_RATE_HZ, Math.max(2 * SAMPLE_RATE_HZ, Math.floor(maxWindowSmp * 0.25)));
    const earliest = Math.max(coreStart + SAMPLE_RATE_HZ, latestOverlap - lookback);

    // 1. Prefer cutting cleanly inside an inter-syllable silence gap (>= 95 ms): zero overlap needed.
    let cutSmp: number | null = null;
    let cleanGapCut = false;
    for (let i = syllables.length - 2; i >= 0; i--) {
      const gapLo = syllables[i].end_smp;
      const gapHi = syllables[i + 1].start_smp;
      if (gapLo > latestClean) continue;
      if (gapHi < earliest) break;
      if (gapHi - gapLo < SILENCE_CUT_MIN_GAP_SMP) continue;
      const lo = Math.max(earliest, gapLo + FRAME_50HZ_SMP);
      const hi = Math.min(latestClean, gapHi - FRAME_50HZ_SMP);
      if (hi >= lo) {
        const mid = Math.round((lo + hi) / 2);
        const snapped = Math.round(mid / FRAME_50HZ_SMP) * FRAME_50HZ_SMP;
        cutSmp = snapped >= lo && snapped <= hi ? snapped : hi;
        cleanGapCut = true;
        break;
      }
    }

    // 2. Otherwise prefer a syllable boundary inside the lookback window with 120 ms overlap crossfade.
    if (cutSmp === null) {
      for (let i = syllables.length - 1; i >= 0; i--) {
        const b = syllables[i].end_smp;
        if (b > latestOverlap) continue;
        if (b < earliest) break;
        const snapped = Math.floor(b / FRAME_50HZ_SMP) * FRAME_50HZ_SMP;
        if (snapped > coreStart && snapped <= latestOverlap) {
          cutSmp = snapped;
          break;
        }
      }
    }

    // 3. Last resort (e.g. a single > 60 s sustained syllable): cut at latest safe 50 Hz frame with overlap.
    if (cutSmp === null) {
      cutSmp = Math.floor(latestOverlap / FRAME_50HZ_SMP) * FRAME_50HZ_SMP;
      if (cutSmp <= coreStart) {
        cutSmp = Math.min(spanEnd, coreStart + Math.max(FRAME_50HZ_SMP, maxWindowSmp - SUBWINDOW_OVERLAP_SMP));
      }
    }

    const coreEndSmp = Math.min(spanEnd, Math.max(coreStart + 1, cutSmp));
    const endSmp = cleanGapCut
      ? coreEndSmp
      : Math.min(spanEnd, Math.min(startSmp + maxWindowSmp, coreEndSmp + SUBWINDOW_OVERLAP_SMP));
    out.push({ startSmp, endSmp, coreStartSmp: coreStart, coreEndSmp });
    coreStart = coreEndSmp;
    prevWasCleanGap = cleanGapCut;
  }

  return out;
}

/**
 * Partition any `[fromSmp, toSmp)` clip range into synthesis windows that each stay strictly
 * within `maxWindowSmp` (default 60 s = 12,000 frames @ 200 Hz), allowing arbitrarily long clips
 * (60 s, 300 s, 600 s+) to be synthesized and stitched seamlessly without hitting engine body caps.
 */
export function partitionClipSynthesisWindows(
  clip: Pick<Clip, 'start_smp' | 'end_smp' | 'syllable_order' | 'syllables'>,
  fromSmp?: number,
  toSmp?: number,
  options?: { splitSentences?: boolean; maxWindowSmp?: number },
): SynthesisWindowSlice[] {
  const start = Math.max(clip.start_smp, fromSmp ?? clip.start_smp);
  const end = Math.min(clip.end_smp, toSmp ?? clip.end_smp);
  if (end <= start) return [];

  const maxWindowSmp = Math.max(
    4 * SAMPLE_RATE_HZ,
    Math.min(DEFAULT_MAX_WINDOW_SMP, Math.floor((options?.maxWindowSmp ?? DEFAULT_MAX_WINDOW_SMP) / FRAME_50HZ_SMP) * FRAME_50HZ_SMP),
  );

  const coarse = options?.splitSentences === false
    ? [{ startSmp: start, endSmp: end }]
    : partitionClipSentenceWindows(clip, start, end);

  const out: SynthesisWindowSlice[] = [];
  for (const w of coarse) {
    out.push(...subdivideSpanToMaxWindow(clip, w.startSmp, w.endSmp, maxWindowSmp));
  }
  return out;
}
