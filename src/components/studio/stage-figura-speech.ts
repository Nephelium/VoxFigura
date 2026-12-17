/**
 * 「声形海报 · 朗读舞台」 (Figura Speech Stage) pure Canvas 2D renderer.
 *
 * Automatically rendered in VoxFigura Studio when a clip has syllables from `语音合成`
 * (without singing score notes) under the `figura` stage look, matching both live monitor
 * preview and 1080p MP4/WebM export. Colours are fixed export colours (AGENTS.md §5.4).
 */
import {
  SAMPLE_RATE_HZ,
  evalF0,
  type Clip,
  type F0ResidualSegment,
  type QtaTargetSpan,
  type SegmentAnchor,
  type Syllable,
  type VcProject,
} from '@vocalcut/core';
import { isAspiratedOrFricativeSegment } from '@/data/consonant-timing';
import { parseVoqsScopedText } from '@/data/voqs-parser';
import type { NleClip } from './nle-timeline';
import type { StageCinemaConfig } from './stage-fx';
import { t } from '@/i18n';
import { FIGURA_COLORS, type FiguraRollBox } from './stage-figura';
import { LYRIC_FONT_STACK, stageLyricFont, stageSansFont, stageSerifFont } from './stage-caption';
import { resolveStageSpeechDisplay } from './stage-speech-label';

export type FiguraStageMode = 'none' | 'singing' | 'speech' | 'title-only';

export interface FiguraSpeechDrawInput {
  project: VcProject;
  phrase: Clip;
  clip: NleClip;
  localSmp: number;
  box: FiguraRollBox;
  cinema: StageCinemaConfig;
  m27RowsPa?: number[][];
  sourceLengthSmp?: number;
}

const SERIF = `${LYRIC_FONT_STACK},serif`;
const SANS = '"VC Inter","VC Noto Sans SC","Segoe UI","Microsoft YaHei",sans-serif';
const IPA_FONT = '"VC Chao Tone","Doulos SIL","VC Noto Sans SC","Segoe UI",sans-serif';
const MONO = '"JetBrains Mono","Consolas",monospace';
const CHAO_DIGITS = ['˩', '˨', '˧', '˦', '˥'] as const;
const CHAO_BAR_RE = /[˩˨˧˦˥]/u;
const OUTER_IPA_BRACKET_RE = /^[\[［]\s*(.+?)\s*[\]］]$/u;
const CJK_SCRIPT_RE = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]/u;
const EXPLICIT_IPA_GLYPH_RE = /[əɛɪʊɔɑɒæʌɜɐɘɵɤɯɨʉʏøœɶɲŋɳʈɖɟɡɢʔɸβθðʃʒʂʐçʝɣχʁħʕɦɬɮɹɻɰɾɽʙʀɫʟʎʋⱱʰʱʷʲˠˤ˞̚ʼˈˌːˑ˥˦˧˨˩꜒꜓꜔꜕꜖]/u;
const SENTENCE_PUNCT_CHAR_RE = /[,，、.。;；:：!！?？|‖…—]/gu;
const STRONG_BREAK_PUNCT_RE = /[.。!！?？;；‖]/u;
const CLAUSE_BREAK_PUNCT_RE = /[,，、:：|]/u;
const FULLWIDTH_PUNCT_RE = /[，。、；：！？…—]/u;

export interface SpeechSentenceUnit {
  syl: Syllable;
  /** Display text for the bottom sentence line (per-syllable outer `[...]` stripped). */
  text: string;
  /** Original syllable text was wrapped in `[...]` IPA brackets. */
  bracketedIpa: boolean;
  /** Uses word-level spacing against adjacent tokens (IPA, Latin, numbers). */
  spacedWord: boolean;
  /** Prefers IPA_FONT for accurate phonetic glyphs and Chao tone bars. */
  preferIpaFont: boolean;
  /** Trailing sentence punctuation aligned from `phrase.source.lyrics`. */
  trailingPunct: string;
  /** Acoustic silence gap after this syllable before the next syllable (ms). */
  pauseAfterMs: number;
}

export type SpeechSentenceDrawItem =
  | { kind: 'bracket'; text: '[' | ']'; spaceBefore: boolean }
  | { kind: 'syl'; unit: SpeechSentenceUnit; spaceBefore: boolean }
  | { kind: 'punct'; text: string; fullWidth: boolean };

export interface SpeechSentenceMeasure {
  measureUnit: (unit: SpeechSentenceUnit) => number;
  measureBracket: (bracket: '[' | ']') => number;
  measurePunct: (punct: string, fullWidth: boolean) => number;
  wordGapPx: number;
  cjkGapPx: number;
}

type Pt = [number, number];

function clamp(v: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, v));
}

function chaikinOpen(pts: readonly Pt[], iterations: number): Pt[] {
  let out: Pt[] = pts.map(p => [p[0], p[1]]);
  for (let k = 0; k < iterations && out.length > 2; k++) {
    const next: Pt[] = [out[0]];
    for (let i = 0; i < out.length - 1; i++) {
      const a = out[i], b = out[i + 1];
      next.push(
        [a[0] * 0.75 + b[0] * 0.25, a[1] * 0.75 + b[1] * 0.25],
        [a[0] * 0.25 + b[0] * 0.75, a[1] * 0.25 + b[1] * 0.75],
      );
    }
    next.push(out[out.length - 1]);
    out = next;
  }
  return out;
}

/** Decide which Figura center-stage mode applies automatically to the active clip. */
export function resolveFiguraStageMode(
  cinema: Pick<StageCinemaConfig, 'look' | 'pianoRoll' | 'speechStage'>,
  phrase: Clip | undefined,
  hasV0Video: boolean,
  scoreNoteCount: number,
): FiguraStageMode {
  if (cinema.look !== 'figura' || hasV0Video) return 'none';
  if (scoreNoteCount > 1) return cinema.pianoRoll ? 'singing' : 'title-only';
  if (cinema.speechStage && hasSpokenSyllables(phrase)) return 'speech';
  return 'title-only';
}

function activeSyllables(phrase: Clip | undefined): Syllable[] {
  if (!phrase) return [];
  const out: Syllable[] = [];
  for (const id of phrase.syllable_order) {
    const syl = phrase.syllables[id];
    if (!syl) continue;
    const txt = (syl.text ?? '').trim();
    if (!txt && !syl.segments?.some(seg => seg.role !== 'rest' && seg.ipa.trim())) continue;
    if (/^(?:sp|sil|<sil>|pause)$/i.test(txt)) continue;
    out.push(syl);
  }
  return out.sort((a, b) => a.start_smp - b.start_smp);
}

export function hasSpokenSyllables(phrase: Clip | undefined): boolean {
  return activeSyllables(phrase).length > 0;
}

function toneDigitsOf(syl: Syllable): string {
  return (syl.tone_levels ?? '').replace(/[^1-5]/g, '');
}

function formatDisplayIpa(syl: Syllable): string {
  const segs = (syl.segments ?? []).filter(s => s.role !== 'rest' && s.ipa.trim() && s.ipa.trim() !== 'sil');
  const raw = segs.length ? segs.map(s => s.ipa.trim()).join('') : (syl.ipa ?? []).join('');
  if (!raw) return '—';
  const digits = toneDigitsOf(syl);
  if (digits && !CHAO_BAR_RE.test(raw)) {
    const chao = [...digits].map(d => CHAO_DIGITS[Number(d) - 1] ?? '').join('');
    return raw + chao;
  }
  return raw;
}

const VOICELESS_IPA_RE = /^(?:sil|sp|pau|p|t|k|q|c|ʈ|ʔ|f|s|ʂ|ɕ|ʃ|θ|ɸ|ç|x|χ|ħ|h|ɬ|ts|tʂ|tɕ|tʃ|pf|kx|qχ|tɬ)(?:ʰ|ʷ|ʲ|ˠ|ˤ|̚|ᵚ|ᵝ|̪|̠)*$/u;

function isSegVoiced(seg: SegmentAnchor): boolean {
  if (seg.role === 'rest' || seg.role === 'aspiration') return false;
  if (seg.voiced === false) return false;
  const ipa = (seg.ipa ?? '').trim();
  if (!ipa || ipa.includes('ʰ') || ipa.includes('̥') || ipa.includes('̊')) return false;
  return !VOICELESS_IPA_RE.test(ipa);
}

function isPhraseVoicedAt(syls: readonly Syllable[], localSmp: number): boolean {
  for (const syl of syls) {
    if (localSmp >= syl.start_smp && localSmp <= syl.end_smp) {
      if (!syl.segments?.length) return true;
      for (const seg of syl.segments) {
        if (localSmp >= seg.start_smp && localSmp <= seg.end_smp) return isSegVoiced(seg);
      }
      return true;
    }
  }
  return false;
}

interface CachedF0Track {
  refHz: number;
  startSmp: number;
  stepSmp: number;
  f0Hz: Float32Array;
  voiced: Uint8Array;
}

const qtaTrackCache = new WeakMap<Clip, CachedF0Track>();

function buildSpeechF0Track(
  phrase: Clip,
  refHz: number,
  m27RowsPa?: number[][],
  sourceLengthSmp?: number,
): CachedF0Track {
  if (m27RowsPa && m27RowsPa.length >= 2) {
    const n = m27RowsPa.length;
    const f0Hz = new Float32Array(n);
    const voiced = new Uint8Array(n);
    for (let k = 0; k < n; k++) {
      const row = m27RowsPa[k];
      const f0 = Number(row?.[17] ?? 0);
      const pr = Number(row?.[18] ?? 0);
      f0Hz[k] = Number.isFinite(f0) && f0 > 40 ? f0 : 0;
      voiced[k] = f0Hz[k] > 40 && (!Number.isFinite(pr) || pr > 40) ? 1 : 0;
    }
    const spanSmp = sourceLengthSmp && sourceLengthSmp > 0 ? sourceLengthSmp : Math.max(SAMPLE_RATE_HZ / 50, phrase.end_smp - phrase.start_smp);
    const stepSmp = Math.max(240, Math.round(spanSmp / Math.max(1, n)));
    return { refHz, startSmp: phrase.start_smp ?? 0, stepSmp, f0Hz, voiced };
  }

  const cached = qtaTrackCache.get(phrase);
  if (cached && Math.abs(cached.refHz - refHz) < 0.1) return cached;

  const spans: QtaTargetSpan[] = [];
  const residuals: F0ResidualSegment[] = [];
  for (const id of phrase.syllable_order) {
    const syl = phrase.syllables[id];
    if (!syl) continue;
    for (const t of syl.targets ?? []) spans.push(t);
    for (const r of syl.overrides?.f0_resid ?? []) residuals.push(r);
  }
  const totalSmp = Math.max(SAMPLE_RATE_HZ / 10, phrase.end_smp ?? 0);
  const stepSmp = 960; // 20 ms = 50 Hz
  const n = Math.max(2, Math.ceil(totalSmp / stepSmp));
  const f0Hz = new Float32Array(n);
  const voiced = new Uint8Array(n);

  if (spans.length > 0) {
    const res = evalF0({
      spans,
      total_smp: totalSmp,
      step_smp: stepSmp,
      f_ref_hz: refHz,
      context: 'speech',
      speech_onset_from_target: true,
      residuals,
      pins: phrase.annotation_controls?.f0_pins,
      vibrato: phrase.annotation_controls?.vibrato,
    });
    if (res.ok) {
      const len = Math.min(n, res.value.f0_hz.length);
      for (let i = 0; i < len; i++) {
        f0Hz[i] = res.value.f0_hz[i];
        voiced[i] = res.value.voiced_mask[i] ? 1 : 0;
      }
    }
  }
  const track: CachedF0Track = { refHz, startSmp: 0, stepSmp, f0Hz, voiced };
  qtaTrackCache.set(phrase, track);
  return track;
}

function hzToChaoLevel(f0Hz: number, refHz: number): number | null {
  if (!Number.isFinite(f0Hz) || f0Hz <= 40) return null;
  const st = 12 * Math.log2(f0Hz / Math.max(50, refHz));
  return 3 + (st + 0.6) / 1.8;
}

function chaoLevelToHz(level: number, refHz: number): number {
  const st = -0.6 + (level - 3) * 1.8;
  return Math.max(50, refHz) * Math.pow(2, st / 12);
}

function stripOuterIpaBrackets(raw: string): { text: string; bracketedIpa: boolean } {
  const trimmed = raw.trim();
  const m = OUTER_IPA_BRACKET_RE.exec(trimmed);
  if (m && m[1]) {
    return { text: m[1], bracketedIpa: true };
  }
  return { text: trimmed, bracketedIpa: false };
}

function extractSentencePunct(raw: string): string {
  const hits = raw.match(SENTENCE_PUNCT_CHAR_RE);
  return hits ? hits.join('') : '';
}

/**
 * Build bottom-sentence display units:
 * - Strips redundant per-syllable `[...]` wrappers (top pitch roll & spotlight card still keep `syl.text`).
 * - Aligns genuine sentence punctuation from `phrase.source.lyrics` while ignoring `[ ]` delimiters & `【...】` tags.
 * - Captures inter-syllable silence gaps for natural break hints during length-based segmentation.
 */
export function buildSpeechSentenceUnits(
  phrase: Clip,
  syls: readonly Syllable[],
): SpeechSentenceUnit[] {
  const norm = (s: string) => s.normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{M}\p{N}]/gu, '');
  const stripped = syls.map(syl => stripOuterIpaBrackets(syl.text ?? ''));
  const rawLyrics = (phrase.source?.lyrics ?? '').trim();
  const cleanedLyrics = rawLyrics
    ? parseVoqsScopedText(rawLyrics).plainText
      .replace(/【[^【】]{1,24}】/gu, ' ')
      .replace(/[\[［\]］]/gu, ' ')
      .trim()
    : '';

  const punctAfter = new Map<number, string>();
  if (cleanedLyrics && syls.length > 0) {
    const joined = stripped.map(s => norm(s.text)).join('');
    const sylEndOffsets: number[] = [];
    let charCursor = 0;
    for (const s of stripped) {
      charCursor += norm(s.text).length;
      sylEndOffsets.push(charCursor);
    }

    if (joined && norm(cleanedLyrics) === joined) {
      let off = 0;
      for (const m of cleanedLyrics.matchAll(/([^\p{P}|\r\n]+)([\p{P}|\r\n]*)/gu)) {
        off += norm(m[1]).length;
        const p = extractSentencePunct(m[2]);
        if (p) {
          const idx = sylEndOffsets.indexOf(off);
          if (idx >= 0) punctAfter.set(idx, (punctAfter.get(idx) ?? '') + p);
        }
      }
    } else if (joined) {
      // Relaxed sequential prefix matching when users tweaked single syllables or inserted pauses.
      let cursor = 0;
      for (const m of cleanedLyrics.matchAll(/([^\p{P}|\r\n]+)([\p{P}|\r\n]*)/gu)) {
        const chunk = norm(m[1]);
        if (!chunk) continue;
        const found = joined.indexOf(chunk, cursor);
        if (found >= 0 && found - cursor <= 8) {
          cursor = found + chunk.length;
          const p = extractSentencePunct(m[2]);
          if (p) {
            const idx = sylEndOffsets.indexOf(cursor);
            if (idx >= 0) punctAfter.set(idx, (punctAfter.get(idx) ?? '') + p);
          }
        }
      }
    }
  }

  return syls.map((syl, i) => {
    const { text, bracketedIpa } = stripped[i];
    const next = syls[i + 1];
    const pauseAfterMs = next
      ? Math.max(0, Math.round(((next.start_smp - syl.end_smp) / SAMPLE_RATE_HZ) * 1000))
      : 0;
    const isCjk = CJK_SCRIPT_RE.test(text);
    const spacedWord = bracketedIpa || (!isCjk && text.length > 0);
    const preferIpaFont = bracketedIpa || EXPLICIT_IPA_GLYPH_RE.test(text);
    return {
      syl,
      text,
      bracketedIpa,
      spacedWord,
      preferIpaFont,
      trailingPunct: punctAfter.get(i) ?? '',
      pauseAfterMs,
    };
  });
}

/**
 * Decorate one sentence segment into drawable items, grouping contiguous bracketed-IPA units
 * inside a single `[...]` pair instead of bracketing every space-separated word individually.
 */
export function buildSentenceSegmentItems(units: readonly SpeechSentenceUnit[]): SpeechSentenceDrawItem[] {
  const items: SpeechSentenceDrawItem[] = [];
  let inBracketGroup = false;
  let prevWasSpaced = false;
  let prevWasHalfwidthPunct = false;

  for (let i = 0; i < units.length; i++) {
    const unit = units[i];
    const next = units[i + 1];

    if (unit.bracketedIpa && !inBracketGroup) {
      const prev = items[items.length - 1];
      const afterFullwidthPunct = prev?.kind === 'punct' && prev.fullWidth;
      items.push({ kind: 'bracket', text: '[', spaceBefore: items.length > 0 && !afterFullwidthPunct });
      inBracketGroup = true;
      items.push({ kind: 'syl', unit, spaceBefore: false });
    } else {
      const prev = items[items.length - 1];
      const afterFullwidthPunct = prev?.kind === 'punct' && prev.fullWidth;
      const needsSpace = items.length > 0 && !afterFullwidthPunct && (
        prevWasHalfwidthPunct
        || unit.spacedWord
        || prevWasSpaced
      );
      items.push({ kind: 'syl', unit, spaceBefore: needsSpace });
    }

    const closesBracketHere = inBracketGroup && (!next || !next.bracketedIpa);
    if (closesBracketHere) {
      items.push({ kind: 'bracket', text: ']', spaceBefore: false });
      inBracketGroup = false;
    }

    if (unit.trailingPunct) {
      const fullWidth = FULLWIDTH_PUNCT_RE.test(unit.trailingPunct);
      items.push({ kind: 'punct', text: unit.trailingPunct, fullWidth });
      prevWasSpaced = false;
      prevWasHalfwidthPunct = !fullWidth;
    } else {
      prevWasSpaced = unit.spacedWord || closesBracketHere;
      prevWasHalfwidthPunct = false;
    }
  }

  return items;
}

/** Estimate display width in pixels for a sentence segment when a Canvas measure callback is not provided. */
function defaultSentenceMeasure(fontPx: number): SpeechSentenceMeasure {
  const estimateText = (text: string) => {
    let w = 0;
    for (const ch of text) {
      w += CJK_SCRIPT_RE.test(ch) || FULLWIDTH_PUNCT_RE.test(ch) ? fontPx * 1.0 : fontPx * 0.58;
    }
    return w;
  };
  return {
    measureUnit: unit => estimateText(unit.text),
    measureBracket: () => fontPx * 0.36,
    measurePunct: (punct, fullWidth) => (fullWidth ? fontPx * 0.92 * [...punct].length : fontPx * 0.36 * [...punct].length),
    wordGapPx: Math.round(fontPx * 0.34),
    cjkGapPx: Math.round(fontPx * 0.14),
  };
}

export function measureSentenceSegmentWidth(
  items: readonly SpeechSentenceDrawItem[],
  measure: SpeechSentenceMeasure,
): number {
  let width = 0;
  for (let i = 0; i < items.length; i++) {
    const item = items[i];
    const prev = items[i - 1];
    if (i > 0) {
      if (item.kind === 'bracket') {
        if (item.spaceBefore) width += measure.wordGapPx;
      } else if (item.kind === 'syl') {
        if (item.spaceBefore) {
          width += measure.wordGapPx;
        } else if (prev?.kind === 'syl') {
          width += measure.cjkGapPx;
        }
      }
    }
    if (item.kind === 'bracket') width += measure.measureBracket(item.text);
    else if (item.kind === 'punct') width += measure.measurePunct(item.text, item.fullWidth);
    else width += measure.measureUnit(item.unit);
  }
  return width;
}

/**
 * Automatically split bottom-sentence units into balanced single-line segments based on rendered width,
 * preferring punctuation and acoustic pause boundaries while avoiding orphan trailing words.
 */
export function segmentSpeechSentenceUnits(
  units: readonly SpeechSentenceUnit[],
  maxLineWidth: number,
  measure: SpeechSentenceMeasure = defaultSentenceMeasure(31),
): SpeechSentenceUnit[][] {
  const n = units.length;
  if (n === 0) return [];
  const safeMaxW = Math.max(160, maxLineWidth);
  const fullItems = buildSentenceSegmentItems(units);
  if (measureSentenceSegmentWidth(fullItems, measure) <= safeMaxW) {
    return [units.slice()];
  }

  const targetW = safeMaxW * 0.84;
  const dp = new Float64Array(n + 1);
  const nextBreak = new Int32Array(n + 1);
  dp.fill(Number.POSITIVE_INFINITY);
  dp[n] = 0;

  for (let i = n - 1; i >= 0; i--) {
    let bestCost = Number.POSITIVE_INFINITY;
    let bestEnd = i + 1;

    for (let j = i; j < n; j++) {
      const slice = units.slice(i, j + 1);
      const segW = measureSentenceSegmentWidth(buildSentenceSegmentItems(slice), measure);
      if (j > i && segW > safeMaxW) break;

      const isLast = j === n - 1;
      const ratio = segW / safeMaxW;
      let cost = 1.6; // Base cost per segment to prevent unnecessary splitting

      if (!isLast) {
        const shortfall = Math.max(0, (targetW - segW) / safeMaxW);
        cost += shortfall * shortfall * 9.5;
        if (ratio < 0.34) cost += 3.8;
      } else if (n >= 4 && ratio < 0.24) {
        // Gently discourage tiny orphan trailing segments when earlier lines can share a word
        cost += 2.2;
      }

      if (!isLast) {
        const endUnit = units[j];
        let boundaryBonus = 0;
        if (STRONG_BREAK_PUNCT_RE.test(endUnit.trailingPunct)) boundaryBonus += 3.8;
        else if (CLAUSE_BREAK_PUNCT_RE.test(endUnit.trailingPunct)) boundaryBonus += 2.6;
        if (endUnit.pauseAfterMs >= 260) boundaryBonus += 1.6;
        cost -= Math.min(4.6, boundaryBonus);
      }

      const total = cost + dp[j + 1];
      if (total < bestCost) {
        bestCost = total;
        bestEnd = j + 1;
      }
    }

    dp[i] = bestCost;
    nextBreak[i] = bestEnd;
  }

  const segments: SpeechSentenceUnit[][] = [];
  let idx = 0;
  while (idx < n) {
    const end = Math.max(idx + 1, nextBreak[idx]);
    segments.push(units.slice(idx, end));
    idx = end;
  }
  return segments;
}

/** Format one segment as plain text (useful for inspection and unit tests). */
export function formatSentenceSegmentText(units: readonly SpeechSentenceUnit[]): string {
  const items = buildSentenceSegmentItems(units);
  let out = '';
  for (let i = 0; i < items.length; i++) {
    const item = items[i];
    if (i > 0 && ((item.kind === 'bracket' && item.spaceBefore) || (item.kind === 'syl' && item.spaceBefore))) {
      out += ' ';
    }
    if (item.kind === 'syl') out += item.unit.text;
    else out += item.text;
  }
  return out;
}

/**
 * Render the complete Figura Speech Poster center stage (top editorial header, five-level tone or
 * natural-intonation F0 roll, giant Hanzi/word & narrow IPA phoneme breakdown card, sentence
 * progress line, and optional red Serif footnote).
 */
export function drawFiguraSpeechStage(ctx: CanvasRenderingContext2D, input: FiguraSpeechDrawInput): void {
  const { project, phrase, clip, localSmp, box, cinema } = input;
  const syls = activeSyllables(phrase);
  if (!syls.length) return;

  const voiceRefHz = project.voices[phrase.voice_id ?? '']?.f0_ref_hz ?? 165;
  const track = buildSpeechF0Track(phrase, voiceRefHz, input.m27RowsPa, input.sourceLengthSmp);
  const hasTones = syls.some(s => toneDigitsOf(s).length > 0);
  const isNat = !hasTones;

  // Estimate effective median voiced F0 when using natural intonation without tone digits
  let axisRefHz = voiceRefHz;
  if (isNat) {
    const voicedHz: number[] = [];
    for (let i = 0; i < track.f0Hz.length; i++) {
      if (track.voiced[i] && track.f0Hz[i] > 45) voicedHz.push(track.f0Hz[i]);
    }
    if (voicedHz.length >= 4) {
      voicedHz.sort((a, b) => a - b);
      axisRefHz = voicedHz[Math.floor(voicedHz.length * 0.5)];
    }
  }

  const x0 = box.x;
  const x1 = box.x + box.w;
  const cw = box.w;
  const localSec = localSmp / SAMPLE_RATE_HZ;
  const hasFootnote = Boolean(cinema.speechFootnote.trim());

  // Vertical layout inside 1080p stage (adaptive to whether footnote is shown)
  const headerY = box.y;
  const rollY = headerY + 58;
  const rollH = hasFootnote ? 344 : 362;
  const cardY = rollY + rollH + 18;
  const cardH = hasFootnote ? 290 : 304;
  const sentY = cardY + cardH + (hasFootnote ? 56 : 70);

  /* ---- 1. Top Minimal Editorial Header (never prints internal model IDs) ---- */
  ctx.save();
  ctx.fillStyle = 'rgba(244, 234, 216, 0.08)';
  ctx.strokeStyle = 'rgba(244, 234, 216, 0.22)';
  ctx.lineWidth = 1.2;
  ctx.beginPath();
  ctx.roundRect(x0, headerY, 134, 38, 19);
  ctx.fill();
  ctx.stroke();

  ctx.fillStyle = FIGURA_COLORS.accent;
  ctx.beginPath();
  ctx.arc(x0 + 19, headerY + 19, 5.5, 0, Math.PI * 2);
  ctx.fill();

  const uiSans = stageSansFont();
  const uiSerif = stageSerifFont();

  ctx.fillStyle = FIGURA_COLORS.cream;
  ctx.font = `700 18px ${uiSans}`;
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  ctx.fillText('VoxFigura', x0 + 32, headerY + 20);

  const speechDisplay = resolveStageSpeechDisplay(phrase, clip);
  const subtitle = speechDisplay.bannerSubtitle.trim();
  if (subtitle) {
    ctx.fillStyle = FIGURA_COLORS.cream;
    ctx.font = `700 21px ${stageSerifFont(subtitle)}`;
    ctx.fillText(subtitle, x0 + 152, headerY + 20, Math.max(120, cw - 450));
  }

  const specParts: string[] = [t('studio.figura.speech.refHz', { hz: Math.round(axisRefHz) })];
  if (clip.speechMeta?.equalDurationMs) specParts.push(t('studio.figura.speech.equalDur', { ms: clip.speechMeta.equalDurationMs }));
  if (clip.speechMeta?.consonantFloorPct) specParts.push(t('studio.figura.speech.consFloorPct', { pct: clip.speechMeta.consonantFloorPct }));
  else if (clip.speechMeta?.consonantFloorMs) specParts.push(t('studio.figura.speech.consFloorMs', { ms: clip.speechMeta.consonantFloorMs }));
  else specParts.push(isNat ? t('studio.figura.speech.naturalIntonation') : t('studio.figura.speech.fiveLevelTone'));
  ctx.textAlign = 'right';
  ctx.fillStyle = 'rgba(244, 234, 216, 0.60)';
  ctx.font = `500 14.5px ${MONO}`;
  ctx.fillText(specParts.join(' · '), x1, headerY + 20);
  ctx.restore();

  /* ---- 2. Pitch / Chao Five-Level Tone Roll ---- */
  const axisW = 94;
  const gx0 = x0 + axisW + 8;
  const gx1 = x1;
  const gw = Math.max(180, gx1 - gx0);

  ctx.save();
  ctx.fillStyle = 'rgba(11, 18, 36, 0.56)';
  ctx.strokeStyle = 'rgba(244, 234, 216, 0.16)';
  ctx.lineWidth = 1.4;
  ctx.beginPath();
  ctx.roundRect(x0, rollY, cw, rollH, 14);
  ctx.fill();
  ctx.stroke();

  const lvlLo = 0.40, lvlHi = 6.55;
  const gy = (lvl: number) => rollY + rollH - ((lvl - lvlLo) / (lvlHi - lvlLo)) * rollH;

  for (let lvl = 1; lvl <= 5; lvl++) {
    const yMid = gy(lvl), yTop = gy(lvl + 0.5), yBot = gy(lvl - 0.5);
    if (lvl % 2 === 0) {
      ctx.fillStyle = 'rgba(244, 234, 216, 0.025)';
      ctx.fillRect(gx0, yTop, gw, yBot - yTop);
    }
    ctx.strokeStyle = lvl === 3 ? 'rgba(244, 234, 216, 0.16)' : 'rgba(244, 234, 216, 0.08)';
    ctx.lineWidth = lvl === 3 ? 1.2 : 1;
    ctx.beginPath();
    ctx.moveTo(gx0, yMid);
    ctx.lineTo(gx1, yMid);
    ctx.stroke();

    const isDarkKey = lvl % 2 === 0;
    const hzVal = Math.round(chaoLevelToHz(lvl, axisRefHz));

    if (isNat) {
      ctx.fillStyle = isDarkKey ? 'rgba(26, 37, 66, 0.85)' : 'rgba(244, 234, 216, 0.12)';
      ctx.beginPath();
      ctx.roundRect(x0 + 6, yTop + 3, axisW - 6, Math.max(16, (yBot - yTop) - 6), 6);
      ctx.fill();
      ctx.fillStyle = isDarkKey ? 'rgba(244,234,216,0.78)' : FIGURA_COLORS.cream;
      ctx.font = `600 13.5px ${MONO}`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(`${hzVal} Hz`, x0 + 6 + (axisW - 6) / 2, yMid);
    } else {
      ctx.fillStyle = isDarkKey ? '#1a2542' : 'rgba(244, 234, 216, 0.92)';
      ctx.beginPath();
      ctx.roundRect(x0 + 6, yTop + 3, axisW - 6, Math.max(16, (yBot - yTop) - 6), 6);
      ctx.fill();
      ctx.fillStyle = isDarkKey ? FIGURA_COLORS.cream : FIGURA_COLORS.ink;
      ctx.font = `700 17px ${SANS}`;
      ctx.textAlign = 'left';
      ctx.textBaseline = 'middle';
      ctx.fillText(String(lvl), x0 + 16, yMid - 7);
      ctx.font = `500 11.5px ${MONO}`;
      ctx.fillStyle = isDarkKey ? 'rgba(244,234,216,0.68)' : 'rgba(28,18,16,0.62)';
      ctx.fillText(`${hzVal}Hz`, x0 + 16, yMid + 10);
      ctx.font = `400 22px ${IPA_FONT}`;
      ctx.fillStyle = isDarkKey ? FIGURA_COLORS.gold : FIGURA_COLORS.accent;
      ctx.textAlign = 'right';
      ctx.fillText(CHAO_DIGITS[lvl - 1], x0 + axisW - 8, yMid);
    }
  }

  ctx.fillStyle = isNat ? FIGURA_COLORS.gold : 'rgba(244, 234, 216, 0.65)';
  ctx.font = `600 13px ${uiSans}`;
  ctx.textAlign = 'center';
  ctx.fillText(isNat ? t('studio.figura.speech.naturalIntonation') : t('studio.figura.speech.fiveLevelTone'), x0 + axisW / 2 + 3, rollY + 24);
  ctx.restore();

  const spanSec = 2.75;
  const playFrac = 0.34;
  const t0 = localSec - spanSec * playFrac;
  const t1 = t0 + spanSec;
  const gx = (sec: number) => gx0 + ((sec - t0) / spanSec) * gw;

  ctx.save();
  ctx.beginPath();
  ctx.rect(gx0, rollY + 2, gw - 2, rollH - 4);
  ctx.clip();

  // Vertical beat-like time grid every 300 ms
  ctx.strokeStyle = 'rgba(244, 234, 216, 0.055)';
  ctx.lineWidth = 1;
  ctx.beginPath();
  for (let s = Math.floor(t0 / 0.3) * 0.3; s <= t1; s += 0.3) {
    const x = gx(s);
    ctx.moveTo(x, rollY);
    ctx.lineTo(x, rollY + rollH);
  }
  ctx.stroke();

  let activeSyl: Syllable | null = null;
  for (const syl of syls) {
    const sStart = syl.start_smp / SAMPLE_RATE_HZ;
    const sEnd = syl.end_smp / SAMPLE_RATE_HZ;
    if (syl.start_smp <= localSmp && localSmp < syl.end_smp) activeSyl = syl;
    if (sEnd < t0 - 0.1 || sStart > t1 + 0.1) continue;

    const xA = gx(sStart) + 2;
    const xB = gx(sEnd) - 2;
    const wS = Math.max(8, xB - xA);
    const isAct = syl.start_smp <= localSmp && localSmp < syl.end_smp;
    const isPast = syl.end_smp <= localSmp;

    if (isAct) {
      ctx.fillStyle = 'rgba(229, 72, 43, 0.11)';
      ctx.fillRect(xA - 2, rollY, wS + 4, rollH);
    }

    let bandTop: number;
    let bandH: number;
    let toneCaption: string;
    const digits = toneDigitsOf(syl);
    if (!digits) {
      const kStart = Math.max(0, Math.floor((syl.start_smp - track.startSmp) / track.stepSmp));
      const kEnd = Math.min(track.f0Hz.length - 1, Math.ceil((syl.end_smp - track.startSmp) / track.stepSmp));
      const lvs: number[] = [];
      for (let k = kStart; k <= kEnd; k++) {
        if (track.voiced[k] && track.f0Hz[k] > 45) {
          const lv = hzToChaoLevel(track.f0Hz[k], axisRefHz);
          if (lv !== null) lvs.push(lv);
        }
      }
      const loLv = lvs.length ? Math.min(...lvs) : 2.85;
      const hiLv = lvs.length ? Math.max(...lvs) : 3.45;
      const yMin = gy(clamp(hiLv, 1.15, 4.95));
      const yMax = gy(clamp(loLv, 1.15, 4.95));
      bandTop = Math.max(rollY + 52, yMin - 12);
      bandH = Math.max(24, (yMax - yMin) + 24);
      toneCaption = isNat ? t('studio.figura.speech.intonationShort') : t('studio.figura.speech.neutralToneShort');
    } else {
      const lvls = [...digits].map(Number);
      const yMin = Math.min(...lvls.map(gy));
      const yMax = Math.max(...lvls.map(gy));
      bandTop = yMin - 10;
      bandH = Math.max(20, (yMax - yMin) + 20);
      toneCaption = digits;
    }

    ctx.fillStyle = isAct ? 'rgba(229, 72, 43, 0.34)' : 'rgba(244, 234, 216, 0.11)';
    ctx.strokeStyle = isAct ? 'rgba(229, 72, 43, 0.85)' : 'rgba(244, 234, 216, 0.22)';
    ctx.lineWidth = isAct ? 1.8 : 1;
    ctx.globalAlpha = isPast ? 0.50 : 1.0;
    ctx.beginPath();
    ctx.roundRect(xA, bandTop, wS, bandH, 7);
    ctx.fill();
    ctx.stroke();

    const labelY = Math.max(rollY + 44, bandTop - 12);
    const charTxt = syl.text || '·';
    const baseCharPx = charTxt.length > 2 ? (isAct ? 24 : 20) : (isAct ? 36 : 29);
    ctx.font = `900 ${baseCharPx}px ${SERIF}`;
    ctx.fillStyle = isAct ? '#ffffff' : FIGURA_COLORS.cream;
    ctx.globalAlpha = isPast ? 0.56 : 1.0;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'alphabetic';
    ctx.fillText(charTxt, (xA + xB) / 2, labelY, Math.max(28, wS + 14));

    ctx.font = !digits ? `500 11.5px ${SANS}` : `500 13px ${MONO}`;
    ctx.fillStyle = isAct ? FIGURA_COLORS.gold : 'rgba(244, 234, 216, 0.54)';
    ctx.textBaseline = 'top';
    ctx.fillText(toneCaption, (xA + xB) / 2, bandTop + bandH + 5);
    ctx.globalAlpha = 1.0;
  }

  // Real or qTA 50 Hz F0 contour
  const f0Runs: Pt[][] = [];
  let curRun: Pt[] = [];
  const kMin = Math.max(0, Math.floor((t0 * SAMPLE_RATE_HZ - track.startSmp) / track.stepSmp) - 2);
  const kMax = Math.min(track.f0Hz.length - 1, Math.ceil((t1 * SAMPLE_RATE_HZ - track.startSmp) / track.stepSmp) + 2);
  for (let k = kMin; k <= kMax; k++) {
    const fSmp = track.startSmp + k * track.stepSmp;
    if (track.voiced[k] && track.f0Hz[k] > 45 && isPhraseVoicedAt(syls, fSmp)) {
      const lv = hzToChaoLevel(track.f0Hz[k], axisRefHz);
      if (lv !== null) {
        curRun.push([gx(fSmp / SAMPLE_RATE_HZ), gy(clamp(lv, 0.55, 5.55))]);
        continue;
      }
    }
    if (curRun.length >= 2) f0Runs.push(curRun);
    curRun = [];
  }
  if (curRun.length >= 2) f0Runs.push(curRun);

  for (const run of f0Runs) {
    const sm = run.length >= 3 ? chaikinOpen(run, 2) : run;
    ctx.strokeStyle = 'rgba(229, 72, 43, 0.28)';
    ctx.lineWidth = 8.0;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.beginPath();
    sm.forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y)));
    ctx.stroke();

    ctx.strokeStyle = '#ff5a3c';
    ctx.lineWidth = 3.2;
    ctx.beginPath();
    sm.forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y)));
    ctx.stroke();
  }

  // Playhead line + live F0 bead
  const px = gx(localSec);
  ctx.strokeStyle = 'rgba(229, 72, 43, 0.92)';
  ctx.lineWidth = 2.2;
  ctx.beginPath();
  ctx.moveTo(px, rollY);
  ctx.lineTo(px, rollY + rollH);
  ctx.stroke();

  const kNow = clamp(Math.round((localSmp - track.startSmp) / track.stepSmp), 0, Math.max(0, track.f0Hz.length - 1));
  if (track.voiced[kNow] && track.f0Hz[kNow] > 45 && isPhraseVoicedAt(syls, localSmp)) {
    const nowLv = hzToChaoLevel(track.f0Hz[kNow], axisRefHz);
    if (nowLv !== null) {
      const ny = gy(clamp(nowLv, 0.55, 5.55));
      ctx.fillStyle = FIGURA_COLORS.cream;
      ctx.strokeStyle = FIGURA_COLORS.accent;
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.arc(px, ny, 6.5, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
    }
  }
  ctx.restore();

  /* ---- 3. Enlarged Center Hanzi / Word & Narrow IPA Spotlight Card ---- */
  let focusSyl: Syllable | null = activeSyl;
  if (!focusSyl) {
    const first = syls[0], last = syls[syls.length - 1];
    if (localSmp < first.start_smp) focusSyl = first;
    else if (localSmp >= last.end_smp) focusSyl = last;
    else {
      for (let i = syls.length - 1; i >= 0; i--) {
        if (syls[i].end_smp <= localSmp) { focusSyl = syls[i]; break; }
      }
    }
  }

  if (focusSyl) {
    ctx.save();
    ctx.fillStyle = 'rgba(13, 21, 42, 0.44)';
    ctx.strokeStyle = 'rgba(244, 234, 216, 0.12)';
    ctx.lineWidth = 1.2;
    ctx.beginPath();
    ctx.roundRect(x0, cardY, cw, cardH, 16);
    ctx.fill();
    ctx.stroke();

    const leftColW = Math.min(318, Math.round(cw * 0.36));
    const charCenterX = x0 + leftColW / 2;
    const charCenterY = cardY + cardH / 2;
    const isLive = Boolean(activeSyl && activeSyl.id === focusSyl.id);
    const elapsedSec = (localSmp - focusSyl.start_smp) / SAMPLE_RATE_HZ;
    const pop = isLive ? (1 + 0.045 * Math.sin(clamp(elapsedSec / 0.09, 0, 1) * Math.PI)) : 1.0;

    if (isLive) {
      const halo = ctx.createRadialGradient(charCenterX, charCenterY, 10, charCenterX, charCenterY, 120);
      halo.addColorStop(0, 'rgba(229, 72, 43, 0.22)');
      halo.addColorStop(1, 'rgba(229, 72, 43, 0)');
      ctx.fillStyle = halo;
      ctx.beginPath();
      ctx.arc(charCenterX, charCenterY, 120, 0, Math.PI * 2);
      ctx.fill();
    }

    const focusText = (focusSyl.text || '').trim() || formatDisplayIpa(focusSyl);
    const focusLen = [...focusText].length;
    const bigFontPx = focusLen <= 1 ? 178 : focusLen === 2 ? 116 : Math.max(54, Math.round(230 / Math.max(2.6, focusLen * 0.65)));

    ctx.save();
    ctx.translate(charCenterX, charCenterY);
    ctx.scale(pop, pop);
    ctx.fillStyle = isLive ? FIGURA_COLORS.cream : 'rgba(244, 234, 216, 0.78)';
    ctx.font = `900 ${bigFontPx}px ${SERIF}`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(focusText, 0, 4, leftColW - 36);
    ctx.restore();

    const divX = x0 + leftColW;
    ctx.strokeStyle = 'rgba(244, 234, 216, 0.14)';
    ctx.lineWidth = 1.2;
    ctx.beginPath();
    ctx.moveTo(divX, cardY + 32);
    ctx.lineTo(divX, cardY + cardH - 32);
    ctx.stroke();

    const infoX = divX + 34;
    const infoMaxW = Math.max(160, x1 - infoX - 24);
    const displayIpa = formatDisplayIpa(focusSyl);
    ctx.fillStyle = FIGURA_COLORS.cream;
    ctx.font = `400 58px ${IPA_FONT}`;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'alphabetic';
    ctx.fillText(`[${displayIpa}]`, infoX, cardY + 100, infoMaxW);

    const digits = toneDigitsOf(focusSyl);
    const tagY = cardY + 138;
    ctx.font = `500 17.5px ${uiSans}`;
    if (isNat) {
      ctx.fillStyle = FIGURA_COLORS.gold;
      ctx.fillText(t('studio.figura.speech.naturalTag'), infoX, tagY, infoMaxW);
    } else {
      ctx.fillStyle = 'rgba(244, 234, 216, 0.68)';
      const schemeTag = (speechDisplay.schemeTag || t('studio.speech.charReading')).trim();
      const toneStr = digits ? t('studio.figura.speech.toneValue', { digits }) : t('studio.figura.speech.neutralTransition');
      ctx.fillText(`${schemeTag} · ${toneStr}`, infoX, tagY, infoMaxW);
    }

    const segs = (focusSyl.segments ?? []).filter(s => s.role !== 'rest' && s.end_smp > s.start_smp);
    const sylDurMs = Math.max(1, Math.round(((focusSyl.end_smp - focusSyl.start_smp) / SAMPLE_RATE_HZ) * 1000));
    const barY = cardY + 168;
    const barH = 44;
    const barW = Math.min(504, infoMaxW);

    if (segs.length > 0) {
      const segDurSum = Math.max(1, segs.reduce((acc, s) => acc + (s.end_smp - s.start_smp), 0));
      let bx = infoX;
      for (const seg of segs) {
        const durMs = Math.max(1, Math.round(((seg.end_smp - seg.start_smp) / SAMPLE_RATE_HZ) * 1000));
        const sw = Math.max(26, ((seg.end_smp - seg.start_smp) / segDurSum) * barW);
        const segAct = seg.start_smp <= localSmp && localSmp < seg.end_smp;
        const isFric = isAspiratedOrFricativeSegment(seg);

        ctx.fillStyle = segAct
          ? FIGURA_COLORS.accent
          : isFric
            ? 'rgba(240, 184, 114, 0.24)'
            : 'rgba(244, 234, 216, 0.11)';
        ctx.strokeStyle = segAct
          ? '#ff7a5c'
          : isFric
            ? 'rgba(240, 184, 114, 0.65)'
            : 'rgba(244, 234, 216, 0.22)';
        ctx.lineWidth = segAct ? 1.8 : 1;
        ctx.beginPath();
        ctx.roundRect(bx + 1.5, barY, Math.max(6, sw - 3), barH, 7);
        ctx.fill();
        ctx.stroke();

        ctx.fillStyle = segAct ? '#ffffff' : (isFric ? FIGURA_COLORS.gold : FIGURA_COLORS.cream);
        ctx.font = `400 22px ${IPA_FONT}`;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(seg.ipa, bx + sw / 2, barY + barH / 2 - 1, Math.max(16, sw - 6));

        ctx.fillStyle = isFric ? FIGURA_COLORS.gold : 'rgba(244, 234, 216, 0.54)';
        ctx.font = `500 13px ${MONO}`;
        ctx.textBaseline = 'top';
        ctx.fillText(`${durMs}ms`, bx + sw / 2, barY + barH + 8, Math.max(24, sw + 6));
        bx += sw;
      }

      const hasAnyFric = segs.some(isAspiratedOrFricativeSegment);
      ctx.fillStyle = 'rgba(244, 234, 216, 0.50)';
      ctx.font = `500 14px ${uiSans}`;
      ctx.textAlign = 'left';
      ctx.textBaseline = 'top';
      ctx.fillText(
        hasAnyFric ? t('studio.figura.speech.sylDurWithFric', { ms: sylDurMs }) : t('studio.figura.speech.sylDur', { ms: sylDurMs }),
        infoX,
        barY + barH + 28,
        infoMaxW,
      );
    }
    ctx.restore();
  }

  /* ---- 4. Sentence Reading Progress Line (length-based auto-segmentation + grouped IPA brackets) ---- */
  const allUnits = buildSpeechSentenceUnits(phrase, syls);
  const hasSpacedWords = allUnits.some(u => u.spacedWord);
  const sentFontPx = hasSpacedWords
    ? Math.round(clamp(cw * 0.036, 26, 32))
    : Math.round(clamp(cw * 0.044, 30, 38));

  ctx.save();
  const fontForUnit = (unit: SpeechSentenceUnit, active = false) => {
    const px = active ? Math.round(sentFontPx * 1.12) : sentFontPx;
    const weight = active ? 800 : (unit.preferIpaFont ? 600 : 700);
    return `${weight} ${px}px ${unit.preferIpaFont ? IPA_FONT : stageLyricFont(unit.text)}`;
  };
  const bracketFont = `600 ${sentFontPx}px ${IPA_FONT}`;
  const punctFont = `700 ${sentFontPx}px ${hasSpacedWords ? IPA_FONT : SERIF}`;

  const widthCache = new Map<string, number>();
  const measureCached = (fontCss: string, text: string): number => {
    const key = `${fontCss}\0${text}`;
    const hit = widthCache.get(key);
    if (hit !== undefined) return hit;
    ctx.font = fontCss;
    const w = ctx.measureText(text).width;
    widthCache.set(key, w);
    return w;
  };

  const sentMeasure: SpeechSentenceMeasure = {
    measureUnit: unit => Math.max(sentFontPx * 0.45, measureCached(fontForUnit(unit, false), unit.text) + (unit.spacedWord ? 2 : 0)),
    measureBracket: br => Math.max(8, measureCached(bracketFont, br) + 2),
    measurePunct: (punct, fullWidth) => Math.max(fullWidth ? sentFontPx * 0.72 : 8, measureCached(punctFont, punct) + (fullWidth ? 2 : 1)),
    wordGapPx: Math.round(sentFontPx * 0.34),
    cjkGapPx: Math.round(sentFontPx * 0.14),
  };

  const maxLineWidth = Math.max(240, cw - 56);
  const segments = segmentSpeechSentenceUnits(allUnits, maxLineWidth, sentMeasure);
  let activeSegIdx = 0;
  if (focusSyl) {
    const foundSeg = segments.findIndex(seg => seg.some(u => u.syl.id === focusSyl!.id));
    if (foundSeg >= 0) activeSegIdx = foundSeg;
  }
  const activeUnits = segments[activeSegIdx] ?? allUnits;
  const segItems = buildSentenceSegmentItems(activeUnits);
  const clippedLeft = activeSegIdx > 0;
  const clippedRight = activeSegIdx < segments.length - 1;

  const measuredItems = segItems.map((item, idx) => {
    const prev = segItems[idx - 1];
    let gapBefore = 0;
    if (idx > 0) {
      if (item.kind === 'bracket') {
        if (item.spaceBefore) gapBefore = sentMeasure.wordGapPx;
      } else if (item.kind === 'syl') {
        if (item.spaceBefore) gapBefore = sentMeasure.wordGapPx;
        else if (prev?.kind === 'syl') gapBefore = sentMeasure.cjkGapPx;
      }
    }
    const w = item.kind === 'bracket'
      ? sentMeasure.measureBracket(item.text)
      : item.kind === 'punct'
        ? sentMeasure.measurePunct(item.text, item.fullWidth)
        : sentMeasure.measureUnit(item.unit);
    return { item, gapBefore, w };
  });

  const totalTextW = measuredItems.reduce((s, m) => s + m.gapBefore + m.w, 0);
  const availW = Math.max(200, cw - (clippedLeft ? 28 : 12) - (clippedRight ? 28 : 12));
  const scaleX = totalTextW > availW ? availW / totalTextW : 1;
  let tx = x0 + (cw - totalTextW * scaleX) / 2;

  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  if (clippedLeft) {
    ctx.font = `700 ${sentFontPx}px ${SERIF}`;
    ctx.fillStyle = 'rgba(244, 234, 216, 0.36)';
    ctx.fillText('…', x0 + 12, sentY);
  }
  if (clippedRight) {
    ctx.font = `700 ${sentFontPx}px ${SERIF}`;
    ctx.fillStyle = 'rgba(244, 234, 216, 0.36)';
    ctx.fillText('…', x1 - 12, sentY);
  }

  for (const { item, gapBefore, w: rawW } of measuredItems) {
    tx += gapBefore * scaleX;
    const slotW = rawW * scaleX;
    const cx = tx + slotW / 2;
    if (item.kind === 'bracket') {
      ctx.font = bracketFont;
      ctx.fillStyle = 'rgba(244, 234, 216, 0.62)';
      ctx.fillText(item.text, cx, sentY, Math.max(10, slotW + 2));
    } else if (item.kind === 'punct') {
      ctx.font = punctFont;
      ctx.fillStyle = 'rgba(244, 234, 216, 0.48)';
      ctx.fillText(item.text, cx, sentY, Math.max(10, slotW + 2));
    } else {
      const s = item.unit.syl;
      const isAct = Boolean(activeSyl && activeSyl.id === s.id);
      const isPast = s.end_smp <= localSmp;
      if (isAct) {
        ctx.font = fontForUnit(item.unit, true);
        ctx.fillStyle = FIGURA_COLORS.accent;
        ctx.fillText(item.unit.text, cx, sentY - 2, Math.max(20, slotW * 1.16));
        const barLen = Math.min(Math.max(18, slotW * 0.88), Math.max(44, slotW));
        ctx.fillRect(cx - barLen / 2, sentY + sentFontPx * 0.66, barLen, 3);
      } else {
        ctx.font = fontForUnit(item.unit, false);
        ctx.fillStyle = isPast ? 'rgba(244, 234, 216, 0.90)' : 'rgba(244, 234, 216, 0.36)';
        ctx.fillText(item.unit.text, cx, sentY, Math.max(18, slotW + 2));
      }
    }
    tx += slotW;
  }

  // Smooth horizontal reading progress bar
  const firstStart = syls[0].start_smp;
  const lastEnd = Math.max(firstStart + 1, syls[syls.length - 1].end_smp);
  const progress = clamp((localSmp - firstStart) / (lastEnd - firstStart), 0, 1);
  const progY = sentY + sentFontPx * 0.92;
  ctx.fillStyle = 'rgba(244, 234, 216, 0.10)';
  ctx.beginPath();
  ctx.roundRect(x0, progY, cw, 4, 2);
  ctx.fill();
  ctx.fillStyle = FIGURA_COLORS.accent;
  ctx.beginPath();
  ctx.roundRect(x0, progY, cw * progress, 4, 2);
  ctx.fill();

  /* ---- 5. Optional Prominent Vermilion-Red Serif Footnote ---- */
  if (hasFootnote) {
    ctx.font = `700 20px ${uiSerif}`;
    ctx.fillStyle = FIGURA_COLORS.footnoteRed;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(cinema.speechFootnote.trim(), x0 + cw / 2, progY + 42, cw);
  }
  ctx.restore();
}
