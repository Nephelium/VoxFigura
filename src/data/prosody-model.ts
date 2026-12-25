import { computed, ref } from 'vue';
import { assertValidF0Hz, isValidF0Hz, msToSamples, samplesToMs, hzToSt, stToHz, type F0PinPoint, type Syllable } from '@vocalcut/core';
import { analyzeJapaneseAccent, applyKoreanPhonologyHangul, normalizeKoreanWord, type JapaneseAccentMora } from '@vocalcut/g2p';
import { buildSegmentsForSyllable, splitIpaToPhonemes } from '@/components/research/research-utils';
import { phoneTraits } from './ipa-segments';
import {
  isSegmentVoicedAt,
  mapPiecewiseTime,
  releasedStopMinDurationMs,
  speechStopTiming,
  type PiecewiseTimePoint,
} from './speech-timing';

const settingKey = 'vocalcut.textProsodyEnabled';
function readSetting(): boolean {
  try { return localStorage.getItem(settingKey) !== 'false'; }
  catch { return true; }
}
export const textProsodyEnabled = ref(readSetting());
export const prosodyRuntimeLoaded = ref(true);
const staticWebMode = typeof __APP_STATIC_WEB__ !== 'undefined' && Boolean(__APP_STATIC_WEB__);
export const effectiveTextProsodyEnabled = computed(
  () => textProsodyEnabled.value && (staticWebMode || prosodyRuntimeLoaded.value),
);

export function setTextProsodyEnabled(enabled: boolean): void {
  textProsodyEnabled.value = enabled;
  try { localStorage.setItem(settingKey, String(enabled)); } catch { /* current session remains usable */ }
}

export function setProsodyRuntimeLoaded(loaded: boolean): void {
  prosodyRuntimeLoaded.value = loaded;
}

type Frame = { ipa: string; duration_ms: number; f0_hz: number; role: string; syl_id: string };
type Prediction = {
  ok: true;
  ja_accent_native?: boolean;
  syllables: { id: string; text: string; tone: string; candidates: { ipa_display: string }[] }[];
  keyframes: Frame[];
  f0_knots: { t: number; hz: number }[];
};

export interface JapaneseProsodyMoraInput {
  text: string;
  ipa: string;
  tone: string;
  pause_ms?: number;
  phrase_end?: boolean;
  accent_phrase_end?: boolean;
  is_question?: boolean;
}

export interface IpaProsodySyllableInput {
  text: string;
  phones: string[];
  tone?: string;
  lang_hint?: 'zh' | 'en' | 'ja' | 'ko' | 'ar' | 'fa' | 'ipa';
  pause_ms?: number;
  phrase_end?: boolean;
  accent_phrase_end?: boolean;
  is_question?: boolean;
  explicit_tone?: boolean;
}

const KO_AP_HIGH_ONSET_JAMO = new Set(['ㄲ', 'ㄸ', 'ㅃ', 'ㅆ', 'ㅉ', 'ㅋ', 'ㅌ', 'ㅍ', 'ㅊ', 'ㅅ', 'ㅎ']);
const KO_AP_HIGH_ONSET_IPA_RE = /^(?:p͈|t͈|k͈|s͈|ɕ͈|tɕ͈|pʰ|tʰ|kʰ|tɕʰ|s|ɕ|h|ç|ɦ)/u;

function computeKoreanApToneSeq(hangulAp: string, count: number, firstPhone?: string): Array<'H' | 'L'> {
  if (count <= 0) return [];
  const norm = normalizeKoreanWord(hangulAp);
  let initHigh = false;
  if (norm) {
    const syls = applyKoreanPhonologyHangul(norm);
    initHigh = syls.length > 0 && KO_AP_HIGH_ONSET_JAMO.has(syls[0][0]);
  } else if (firstPhone) {
    initHigh = KO_AP_HIGH_ONSET_IPA_RE.test(firstPhone.trim());
  }
  const t0: 'H' | 'L' = initHigh ? 'H' : 'L';
  if (count === 1) return [t0];
  if (count === 2) return [t0, 'H'];
  if (count === 3) return initHigh ? ['H', 'L', 'H'] : ['L', 'H', 'H'];
  if (count === 4) return [t0, 'H', 'L', 'H'];
  return [t0, 'H', ...new Array<'L'>(count - 3).fill('L'), 'H'];
}

function enrichKoreanApInIpaSyllables(
  ipaSyllables: IpaProsodySyllableInput[],
  meta: readonly { sourceWord?: string; syllableIndex?: number; syllableCount?: number; pause: number; phraseEnd: boolean; linkedToNext: boolean }[],
): void {
  const n = ipaSyllables.length;
  if (n === 0 || meta.length !== n) return;
  let i = 0;
  while (i < n) {
    if (ipaSyllables[i].lang_hint !== 'ko') {
      i++;
      continue;
    }
    // Group contiguous Korean syllables belonging to one pWord (AP).
    let j = i;
    while (j + 1 < n && ipaSyllables[j + 1].lang_hint === 'ko') {
      const curM = meta[j];
      const nxtM = meta[j + 1];
      const curEndsWord =
        Boolean(curM.sourceWord) &&
        typeof curM.syllableIndex === 'number' &&
        typeof curM.syllableCount === 'number' &&
        curM.syllableIndex + 1 >= curM.syllableCount;
      const nxtStartsNewWord =
        Boolean(nxtM.sourceWord) &&
        (nxtM.sourceWord !== curM.sourceWord || nxtM.syllableIndex === 0);
      const hasBreak =
        curM.phraseEnd ||
        (!curM.linkedToNext && curM.pause > 0);
      if (curEndsWord || nxtStartsNewWord || hasBreak) break;
      j++;
    }
    ipaSyllables[j].accent_phrase_end = true;
    const anyTonePresent = ipaSyllables.slice(i, j + 1).some((s) => Boolean(s.tone && s.tone.trim()));
    if (!anyTonePresent) {
      const hangulAp =
        meta[i].sourceWord && normalizeKoreanWord(meta[i].sourceWord!)
          ? meta[i].sourceWord!
          : ipaSyllables.slice(i, j + 1).map((s) => s.text).join('');
      const seq = computeKoreanApToneSeq(hangulAp, j - i + 1, ipaSyllables[i].phones[0]);
      for (let k = i; k <= j; k++) {
        ipaSyllables[k].tone = seq[k - i];
      }
    }
    i = j + 1;
  }
}

/**
 * Extend Text2Prosody knots so the pin covers the whole clip [0, totalSmp),
 * holding the first and last knot values outside the knot range. This matches
 * the reference `np.interp` over the full 50 Hz grid in kf_ipa_synth, so qTA
 * never takes over (and jumps) before the first or after the last knot.
 */
export function holdProsodyPinEnds(points: readonly F0PinPoint[], totalSmp: number): F0PinPoint[] {
  const sorted = [...points].sort((a, b) => a.t_smp - b.t_smp);
  if (!sorted.length || !Number.isInteger(totalSmp) || totalSmp <= 0) return sorted;
  const first = sorted[0], last = sorted[sorted.length - 1];
  return [
    ...(first.t_smp > 0 ? [{ t_smp: 0, f0_hz: first.f0_hz }] : []),
    ...sorted,
    ...(last.t_smp < totalSmp ? [{ t_smp: totalSmp, f0_hz: last.f0_hz }] : []),
  ];
}

export function supportsProsodyText(text: string): boolean {
  return /[\p{Script=Han}\p{Script=Latin}]/u.test(text)
    && !/[\[\p{Script=Hiragana}\p{Script=Katakana}]/u.test(text);
}

export type ProsodyPredictionPayload = Prediction;

function scaledProsodyFrameMs(frame: Frame, rateScale: number): number {
  const safeScale = Number.isFinite(rateScale) && rateScale > 0 ? rateScale : 1;
  const traits = frame.role === 'silence' ? undefined : phoneTraits(frame.ipa);
  let floorMs: number;
  if (frame.role === 'silence') {
    floorMs = 10;
  } else if (frame.role === 'closure') {
    floorMs = traits?.unreleased || traits?.base === 'ʔ' ? 10 : 20;
  } else if (frame.role === 'release') {
    floorMs = traits?.unreleased ? 1 : traits?.affricate ? 38 : 23;
  } else if (frame.role === 'aspiration') {
    floorMs = traits?.affricate ? 75 : 55;
  } else if (
    traits?.stop &&
    !traits.unreleased &&
    traits.base !== 'ʔ' &&
    frame.duration_ms >= 25
  ) {
    // Protect single-keyframe predicted stops/affricates (ja_moras / ipa_syllables) from dropping
    // below 50 Hz frame-safe closure + release minimums at fast rates (e.g. 1.3x), without inflating
    // tiny synthetic edge-case fixtures (< 25 ms).
    floorMs = Math.min(frame.duration_ms, releasedStopMinDurationMs(frame.ipa));
  } else {
    floorMs = 15;
  }
  return Math.max(floorMs, Math.round(frame.duration_ms * safeScale));
}

export function buildSpeechProsodyClipData(
  data: Prediction,
  speaker: string,
  rateScale = 1,
  baseF0Hz = 165,
  poseSetId?: string,
): {
  syllableOrder: string[];
  syllables: Record<string, Syllable>;
  totalSmp: number;
  pitch: F0PinPoint[];
  jaAccentNative?: boolean;
} {
  const bySyllable = new Map<
    string,
    Array<{
      frame: Frame;
      startMs: number;
      endMs: number;
      closureMs: number;
      release?: Frame;
      releaseTotalMs?: number;
    }>
  >();
  const timeWarp: PiecewiseTimePoint[] = [{ orig: 0, next: 0 }];
  let origMs = 0;
  let curMs = 0;
  for (const frame of data.keyframes) {
    const startMs = curMs;
    const durMs = scaledProsodyFrameMs(frame, rateScale);
    origMs += frame.duration_ms;
    curMs += durMs;
    timeWarp.push({ orig: origMs, next: curMs });
    if (frame.role === 'silence' || !frame.syl_id) continue;
    if (!bySyllable.has(frame.syl_id)) bySyllable.set(frame.syl_id, []);
    const frames = bySyllable.get(frame.syl_id)!;
    const previous = frames.at(-1);
    if (previous?.frame.role === 'closure' && !previous.release && ['release', 'aspiration'].includes(frame.role)) {
      previous.endMs = curMs;
      previous.release = frame;
      previous.releaseTotalMs = durMs;
    } else {
      frames.push({ frame, startMs, endMs: curMs, closureMs: durMs });
    }
  }
  const pitch = data.f0_knots.map((p) => ({
    t_smp: msToSamples(mapPiecewiseTime(timeWarp, p.t * 1000)),
    f0_hz: p.hz,
  }));
  const outside = pitch.find(p => !isValidF0Hz(p.f0_hz));
  if (outside) throw new Error(`模型基频 ${outside.f0_hz} Hz 无效（须大于 0 Hz）`);
  const syllables: Record<string, Syllable> = {};
  let prevSylEndMs = -1;
  for (const modelSyl of data.syllables) {
    const frames = bySyllable.get(modelSyl.id);
    if (!frames?.length) continue;
    const first = frames[0], last = frames.at(-1)!;
    const sylPrecededByGap = prevSylEndMs < 0 || first.startMs - prevSylEndMs > 1;
    prevSylEndMs = last.endMs;
    const startSmp = msToSamples(first.startMs), endSmp = msToSamples(last.endMs);
    const ipa = frames.map(({ frame, release }) => release?.ipa.includes('ʰ') && !frame.ipa.includes('ʰ') ? `${frame.ipa}ʰ` : frame.ipa);
    const frameDurationsMs = frames.map(t => Math.max(1, t.endMs - t.startMs));
    const segments = buildSegmentsForSyllable(modelSyl.id, ipa, startSmp, endSmp, speaker, poseSetId, {
      speechPhoneMs: frameDurationsMs,
    });
    segments.forEach((seg, i) => {
      const timing = frames[i];
      seg.start_smp = msToSamples(timing.startMs);
      seg.end_smp = msToSamples(timing.endMs);
      const segDurMs = timing.endMs - timing.startMs;
      const hasFollowingVowel = segments.slice(i + 1).some((s) => {
        const tr = phoneTraits(s.ipa);
        return tr.vowel || tr.syllabic;
      });
      if (timing.frame.role === 'closure' && timing.release) {
        const isFinalCoda = seg.role === 'coda' && !hasFollowingVowel;
        const isInitial = i === 0 && sylPrecededByGap;
        const traits = phoneTraits(seg.ipa);
        seg.stop_timing = speechStopTiming(seg.ipa, segDurMs, {
          unreleased: traits.unreleased,
          isInitial,
          isCoda: isFinalCoda,
        });
        seg.elastic = false;
      } else if (seg.stop_timing && seg.stop_timing.closure_ms + seg.stop_timing.release_ms > segDurMs) {
        if (segDurMs < 11) {
          throw new Error(`模型音段 [${seg.ipa}] 低于塞音闭塞和释放下限`);
        }
        const traits = phoneTraits(seg.ipa);
        if (seg.stop_timing.auto_generated && !seg.stop_timing.locked) {
          seg.stop_timing = speechStopTiming(seg.ipa, segDurMs, {
            unreleased: traits.unreleased,
            isInitial: i === 0 && sylPrecededByGap,
            isCoda: seg.role === 'coda' && !hasFollowingVowel,
          });
        } else {
          // Preserve rigid floor (closure >= 10 ms, release >= 1 ms) when neural timing predicts a short normal-role stop
          const closureMs = Math.max(10, Math.min(seg.stop_timing.closure_ms, Math.floor(segDurMs * 0.72)));
          const releaseMs = Math.max(1, Math.min(seg.stop_timing.release_ms, Math.floor(segDurMs - closureMs)));
          const aspMs = Math.max(0, Math.min(seg.stop_timing.aspiration_ms, Math.floor(segDurMs - closureMs - releaseMs)));
          seg.stop_timing = {
            ...seg.stop_timing,
            closure_ms: closureMs,
            release_ms: releaseMs,
            aspiration_ms: aspMs,
            vot_ms: Math.min(seg.stop_timing.vot_ms, releaseMs + aspMs),
          };
        }
      }
    });
    const nucleus = Math.max(0, segments.findIndex(seg => seg.role === 'nucleus'));
    const id = modelSyl.id;
    const readings = modelSyl.candidates.map(candidate => candidate.ipa_display).filter(Boolean);
    syllables[id] = {
      id, text: modelSyl.text, ipa, nucleus_index: nucleus, start_smp: startSmp, end_smp: endSmp,
      tone_levels: modelSyl.tone, reading_candidates: readings.length > 1 ? readings : undefined,
      anchor: { policy: 'speech_timing', lead_ms: null, bias_ms: 0 }, segments,
      targets: [{ id: `${id}_t0`, span_id: id, start_smp: startSmp, end_smp: endSmp, voiced: true,
        candidates: { default: { m_st_per_s: 0, b_end_st: hzToSt(frames[nucleus].frame.f0_hz, baseF0Hz > 0 ? baseF0Hz : 165), lambda_per_s: 34, source: 'default' } } }],
      overrides: { poses: [], f0_resid: [], pressure: [{ u: 0, pressure_pa: 640 }, { u: .35, pressure_pa: 840 },
        { u: .85, pressure_pa: 760 }, { u: 1, pressure_pa: 500 }], glottis: [{ u0: 0, u1: 1, preset: 'modal', blend: 1 }] },
    };
  }
  const syllableOrder = Object.keys(syllables);
  if (!syllableOrder.length) throw new Error('文本未获得可用的模型音节');
  const totalSmp = msToSamples(curMs);
  return {
    syllableOrder,
    syllables,
    totalSmp,
    pitch: holdProsodyPinEnds(pitch, totalSmp),
    jaAccentNative: data.ja_accent_native,
  };
}

export async function predictSpeechProsody(
  text: string,
  speaker: string,
  rateScale = 1,
  lang?: 'auto' | 'zh' | 'en' | 'ja' | 'ko' | 'ar' | 'fa' | 'ipa',
  baseF0Hz?: number,
  options?: {
    speedScale?: number;
    jaMoras?: JapaneseProsodyMoraInput[];
    ipaSyllables?: IpaProsodySyllableInput[];
    poseSetId?: string;
  },
): Promise<{
  syllableOrder: string[];
  syllables: Record<string, Syllable>;
  totalSmp: number;
  pitch: F0PinPoint[];
  jaAccentNative?: boolean;
}> {
  const safeBaseF0 = typeof baseF0Hz === 'number' && Number.isFinite(baseF0Hz) && baseF0Hz > 0 ? baseF0Hz : undefined;
  const safeSpeed = typeof options?.speedScale === 'number' && Number.isFinite(options.speedScale) && options.speedScale >= 0.5 && options.speedScale <= 2.0
    ? options.speedScale
    : undefined;
  if (__APP_STATIC_WEB__) {
    const { browserProsody } = await import('./browser-prosody');
    const prediction = await browserProsody(text, lang, safeBaseF0, {
      speedScale: safeSpeed,
      jaMoras: options?.jaMoras,
      ipaSyllables: options?.ipaSyllables,
    });
    return buildSpeechProsodyClipData(prediction, speaker, rateScale, safeBaseF0 ?? 165, options?.poseSetId);
  }
  const response = await fetch('/api/models/text-prosody', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      text,
      tone_sandhi: true,
      ...(lang ? { lang } : {}),
      ...(safeBaseF0 !== undefined ? { base_f0: safeBaseF0 } : {}),
      ...(safeSpeed !== undefined ? { speed_scale: safeSpeed } : {}),
      ...(options?.jaMoras?.length ? { ja_moras: options.jaMoras } : {}),
      ...(options?.ipaSyllables?.length ? { ipa_syllables: options.ipaSyllables } : {}),
    }),
    signal: AbortSignal.timeout(12000),
  });
  const data = await response.json() as Prediction | { ok: false; error?: { hint?: string }; hint?: string };
  if (!data.ok) throw new Error(data.error?.hint ?? data.hint ?? '韵律模型不可用');
  return buildSpeechProsodyClipData(data, speaker, rateScale, safeBaseF0 ?? 165, options?.poseSetId);
}

export interface MixedProsodyRowInput {
  word: string;
  language?: 'zh' | 'en' | 'ja' | 'ko' | 'ipa';
  ipaPhones?: readonly string[];
  ipaTone?: string;
  /** Tone / stress conditioning string for text rows (`zh` Chao digits, `en` '1'|'2'|'0', `ja` 'L'|'H'|'H↘'). */
  prosodyTone?: string;
  /** True when the syllable's tone was explicitly annotated by the user (skips automatic sandhi). */
  explicitTone?: boolean;
  ipaTimingOnly?: boolean;
  /** Explicit language prosody hint from a preceding `【中文】`/`【英语】`/etc. bracket tag. */
  prosodyLangHint?: 'zh' | 'en' | 'ja' | 'ko' | 'ar' | 'fa' | 'ipa';
  endsWithQuestion?: boolean;
  sourceWord?: string;
  explicitAnnotation?: string;
  syllableIndex?: number;
  syllableCount?: number;
  pause: number;
  phraseEnd?: boolean;
  linkedToNext?: boolean;
  eligible: boolean;
  groupKey?: string;
}

export interface MixedProsodyRun {
  startIndex: number;
  endIndex: number;
  text: string;
  timingOnly?: boolean;
  ipaSyllables?: IpaProsodySyllableInput[];
}

/**
 * Extract contiguous Mandarin/English, unmarked `[IPA]`, or timing-only toned `[IPA]` runs
 * from a mixed-language row sequence so Text2Prosody-Lite (incl. `LANG_IPA=3`) can predict
 * natural durations, micro-pauses, and intonation while preserving hand-marked Chao tones.
 */
export function extractMixedProsodyRuns(rows: readonly MixedProsodyRowInput[]): MixedProsodyRun[] {
  const runs: MixedProsodyRun[] = [];
  let runStart = -1;
  let activeGroup: string | undefined;
  let activeKind: 'text' | 'ipa' | 'ipa-timing' | undefined;

  const flush = (endIndex: number) => {
    if (runStart < 0 || endIndex <= runStart) {
      runStart = -1;
      activeGroup = undefined;
      activeKind = undefined;
      return;
    }
    const kind = activeKind ?? 'text';
    const parts: string[] = [];
    const ipaSyllables: IpaProsodySyllableInput[] = [];
    const ipaSyllableMeta: Array<{
      sourceWord?: string;
      syllableIndex?: number;
      syllableCount?: number;
      pause: number;
      phraseEnd: boolean;
      linkedToNext: boolean;
    }> = [];
    let allTextRowsHavePhones = kind === 'text';
    let hasExplicitLangHint = false;
    let prevLang: 'zh' | 'en' | 'ja' | 'ko' | 'ipa' | undefined;
    for (let i = runStart; i < endIndex; i++) {
      const row = rows[i];
      if (kind === 'ipa' || kind === 'ipa-timing') {
        const cleanPhones = (row.ipaPhones ?? [])
          .map((p) => p.replace(/[\[\]\s]+/gu, '').trim())
          .filter(Boolean);
        const hint = row.prosodyLangHint ?? 'ipa';
        if (hint !== 'ipa') hasExplicitLangHint = true;
        if (cleanPhones.length > 0) {
          if (parts.length > 0 && !parts[parts.length - 1].endsWith(' ')) {
            parts.push(' ');
          }
          parts.push(`[${cleanPhones.join(' ')}]`);
          prevLang = 'ipa';
          const ipaToneStr = row.prosodyTone ?? row.ipaTone;
          ipaSyllables.push({
            text: row.word || cleanPhones.join(''),
            phones: cleanPhones,
            ...(ipaToneStr ? { tone: ipaToneStr } : {}),
            lang_hint: hint,
            pause_ms: row.linkedToNext ? 0 : Math.max(0, row.pause),
            phrase_end: Boolean(row.phraseEnd || (!row.linkedToNext && row.pause >= 180)),
            ...(row.endsWithQuestion ? { is_question: true } : {}),
          });
          ipaSyllableMeta.push({
            sourceWord: row.sourceWord,
            syllableIndex: row.syllableIndex,
            syllableCount: row.syllableCount,
            pause: row.pause,
            phraseEnd: Boolean(row.phraseEnd),
            linkedToNext: Boolean(row.linkedToNext),
          });
        }
        // IPA syllable break `.` and space default to 0 ms continuous transition (`(.)` inserts 80 ms short pause);
        // explicit `|` / `(..)` / comma (180 ms), `‖` / `(...)` / outside dot (350 ms), or phraseEnd emits phrase punctuation.
        if (i + 1 < endIndex && !row.linkedToNext && (row.phraseEnd || row.pause >= 180)) {
          parts.push(row.endsWithQuestion ? '? ' : row.pause >= 300 ? '. ' : ', ');
          prevLang = undefined;
        }
        continue;
      }
      const lang: 'zh' | 'en' | 'ja' | 'ko' =
        row.language === 'en' ? 'en' : row.language === 'ja' ? 'ja' : row.language === 'ko' ? 'ko' : 'zh';
      const cleanPhones = (row.ipaPhones ?? [])
        .map((p) => p.replace(/[\[\]\s]+/gu, '').trim())
        .filter(Boolean);
      if (cleanPhones.length > 0) {
        const isLastInWordForPause =
          !row.sourceWord ||
          typeof row.syllableIndex !== 'number' ||
          typeof row.syllableCount !== 'number' ||
          row.syllableIndex + 1 >= row.syllableCount;
        const effectivePause = row.linkedToNext ? 0 : Math.max(0, row.pause);
        const effectivePhraseEnd = Boolean(
          isLastInWordForPause && (row.phraseEnd || (!row.linkedToNext && row.pause >= 160)),
        );
        const hint = row.prosodyLangHint ?? lang;
        const toneStr = row.prosodyTone ?? row.ipaTone;
        ipaSyllables.push({
          text: row.word || cleanPhones.join(''),
          phones: cleanPhones,
          ...(toneStr ? { tone: toneStr } : {}),
          lang_hint: hint,
          pause_ms: effectivePause,
          phrase_end: effectivePhraseEnd,
          ...(row.endsWithQuestion ? { is_question: true } : {}),
          ...(row.explicitTone ? { explicit_tone: true } : {}),
        });
        ipaSyllableMeta.push({
          sourceWord: row.sourceWord,
          syllableIndex: row.syllableIndex,
          syllableCount: row.syllableCount,
          pause: effectivePause,
          phraseEnd: effectivePhraseEnd,
          linkedToNext: Boolean(row.linkedToNext),
        });
      } else {
        allTextRowsHavePhones = false;
      }
      // Multi-syllable English words share `sourceWord`; emit the full spelling once.
      const isContinuationSyllable =
        Boolean(row.sourceWord) &&
        typeof row.syllableIndex === 'number' &&
        row.syllableIndex > 0 &&
        i > runStart &&
        rows[i - 1]?.sourceWord === row.sourceWord;
      if (!isContinuationSyllable) {
        const baseToken = (row.sourceWord || row.word).trim();
        const token =
          lang === 'zh' && row.explicitAnnotation && /^\p{Script=Han}$/u.test(baseToken)
            ? `${baseToken}(${row.explicitAnnotation})`
            : baseToken;
        if (token) {
          const prevPart = parts[parts.length - 1];
          const afterZhPunct = prevPart === '，' || prevPart === '。';
          if (parts.length > 0 && !afterZhPunct && (lang === 'en' || prevLang === 'en' || lang === 'ko' || prevLang === 'ko')) {
            parts.push(' ');
          }
          parts.push(token);
          prevLang = lang;
        }
      }
      const isLastInWord =
        !row.sourceWord ||
        typeof row.syllableIndex !== 'number' ||
        typeof row.syllableCount !== 'number' ||
        row.syllableIndex + 1 >= row.syllableCount;
      if (isLastInWord && i + 1 < endIndex && !row.linkedToNext && (row.phraseEnd || row.pause >= 160)) {
        const useAsciiPunct = lang === 'en' || lang === 'ko';
        parts.push(row.endsWithQuestion ? (useAsciiPunct ? '? ' : '？') : row.pause >= 300 ? (useAsciiPunct ? '. ' : '。') : (useAsciiPunct ? ', ' : '，'));
        prevLang = undefined;
      }
    }
    if (ipaSyllables.length > 0) {
      enrichKoreanApInIpaSyllables(ipaSyllables, ipaSyllableMeta);
    }
    let text = parts.join('').replace(/\s+/gu, ' ').trim();
    if ((kind === 'ipa' || kind === 'ipa-timing') && text && !/[.,!?。！？]$/u.test(text)) {
      text = `${text}.`;
    }
    const useStructuredTextPayload = kind === 'text' && allTextRowsHavePhones && ipaSyllables.length === (endIndex - runStart);
    const useIpaSyllablesPayload =
      ipaSyllables.length > 0 && (kind === 'ipa-timing' || hasExplicitLangHint || useStructuredTextPayload);
    if (text && (useIpaSyllablesPayload ? ipaSyllables.length > 0 : kind === 'ipa' ? text.includes('[') : supportsProsodyText(text))) {
      runs.push(
        kind === 'ipa-timing'
          ? { startIndex: runStart, endIndex, text, timingOnly: true, ipaSyllables }
          : useIpaSyllablesPayload
            ? { startIndex: runStart, endIndex, text, ipaSyllables }
            : { startIndex: runStart, endIndex, text },
      );
    }
    runStart = -1;
    activeGroup = undefined;
    activeKind = undefined;
  };

  for (let i = 0; i < rows.length; i++) {
    const row = rows[i];
    const hasEmbeddedContext =
      activeKind === 'text' ||
      (rows[i + 1]?.eligible &&
        (rows[i + 1].groupKey ?? '') === (row.groupKey ?? '') &&
        (rows[i + 1].language === 'zh' || rows[i + 1].language === 'en' || rows[i + 1].language === 'ja' || rows[i + 1].language === 'ko'));
    const canEmbedIpaInTextRun =
      row.eligible &&
      row.language === 'ipa' &&
      !row.ipaTimingOnly &&
      Boolean(row.ipaPhones?.length) &&
      hasEmbeddedContext &&
      ((row.prosodyLangHint && row.prosodyLangHint !== 'ipa') || !row.ipaTone);
    const isEligibleIpa = !canEmbedIpaInTextRun && row.eligible && row.language === 'ipa' && Boolean(row.ipaPhones?.length);
    const isEligibleText =
      canEmbedIpaInTextRun ||
      (row.eligible &&
        (row.language === 'zh' ||
          row.language === 'en' ||
          ((row.language === 'ja' || row.language === 'ko') && Boolean(row.ipaPhones?.length))));
    if (!isEligibleText && !isEligibleIpa) {
      flush(i);
      continue;
    }
    const rowKind: 'text' | 'ipa' | 'ipa-timing' = isEligibleIpa
      ? (row.ipaTimingOnly ? 'ipa-timing' : 'ipa')
      : 'text';
    const effectiveGroup = `${row.groupKey ?? ''}|${isEligibleIpa ? (row.prosodyLangHint ?? 'ipa') : ''}`;
    if (runStart >= 0 && (effectiveGroup !== activeGroup || rowKind !== activeKind)) {
      flush(i);
    }
    if (runStart < 0) {
      runStart = i;
      activeGroup = effectiveGroup;
      activeKind = rowKind;
    }
    const isLastInWord =
      rowKind !== 'text' ||
      !row.sourceWord ||
      typeof row.syllableIndex !== 'number' ||
      typeof row.syllableCount !== 'number' ||
      row.syllableIndex + 1 >= row.syllableCount;
    if (isLastInWord && !row.linkedToNext && row.pause >= 300) {
      flush(i + 1);
    }
  }
  flush(rows.length);
  return runs;
}

/**
 * Map a single Text2Prosody-Lite run's predicted F0 knots onto the target syllable spans
 * in the full mixed-language clip timeline. The resulting pin points stay strictly inside
 * `[targetSyllables[0].start_smp, targetSyllables.at(-1).end_smp]` so adjacent `[IPA]`
 * segments keep their own pitch/tone targets untouched.
 */
export function mapProsodyRunPitchToTimeline(
  predicted: {
    syllableOrder: readonly string[];
    syllables: Readonly<Record<string, Pick<Syllable, 'start_smp' | 'end_smp'>>>;
    pitch: readonly F0PinPoint[];
  },
  targetSyllables: readonly Pick<Syllable, 'start_smp' | 'end_smp'>[],
  runRows?: readonly ProsodyDurationRowInput[],
): F0PinPoint[] {
  if (!predicted.pitch.length || !predicted.syllableOrder.length || !targetSyllables.length) {
    return [];
  }
  const predSyls = predicted.syllableOrder
    .map((id) => predicted.syllables[id])
    .filter((s): s is Pick<Syllable, 'start_smp' | 'end_smp'> => Boolean(s && s.end_smp > s.start_smp));
  if (!predSyls.length) return [];

  const predStart = predSyls[0].start_smp;
  const predEnd = predSyls[predSyls.length - 1].end_smp;
  const targetStart = targetSyllables[0].start_smp;
  const targetEnd = targetSyllables[targetSyllables.length - 1].end_smp;
  if (predEnd <= predStart || targetEnd <= targetStart) return [];

  const timeWarp: PiecewiseTimePoint[] = [];
  if (predSyls.length === targetSyllables.length) {
    for (let i = 0; i < predSyls.length; i++) {
      timeWarp.push({ orig: predSyls[i].start_smp, next: targetSyllables[i].start_smp });
      timeWarp.push({ orig: predSyls[i].end_smp, next: targetSyllables[i].end_smp });
    }
  } else {
    let groupedMatched = false;
    if (runRows && runRows.length === targetSyllables.length) {
      const groups: number[][] = [];
      for (let i = 0; i < runRows.length; i++) {
        const row = runRows[i];
        const prev = i > 0 ? runRows[i - 1] : undefined;
        const isCont =
          Boolean(row.sourceWord) &&
          typeof row.syllableIndex === 'number' &&
          row.syllableIndex > 0 &&
          prev?.sourceWord === row.sourceWord;
        if (isCont && groups.length > 0) groups[groups.length - 1].push(i);
        else groups.push([i]);
      }
      if (groups.length === predSyls.length) {
        for (let g = 0; g < groups.length; g++) {
          const firstIdx = groups[g][0];
          const lastIdx = groups[g][groups[g].length - 1];
          timeWarp.push({ orig: predSyls[g].start_smp, next: targetSyllables[firstIdx].start_smp });
          timeWarp.push({ orig: predSyls[g].end_smp, next: targetSyllables[lastIdx].end_smp });
        }
        groupedMatched = true;
      }
    }
    if (!groupedMatched) {
      timeWarp.push({ orig: predStart, next: targetStart });
      timeWarp.push({ orig: predEnd, next: targetEnd });
    }
  }

  // Deduplicate/ensure strictly non-decreasing `orig` knots for piecewise linear mapping.
  const cleanWarp: PiecewiseTimePoint[] = [];
  for (const pt of timeWarp) {
    const prev = cleanWarp[cleanWarp.length - 1];
    if (!prev || pt.orig > prev.orig) {
      cleanWarp.push(pt);
    } else if (pt.orig === prev.orig) {
      cleanWarp[cleanWarp.length - 1] = pt;
    }
  }
  if (cleanWarp.length < 2) return [];

  const sortedPitch = [...predicted.pitch].sort((a, b) => a.t_smp - b.t_smp);
  const mapped: F0PinPoint[] = [];
  for (const pt of sortedPitch) {
    if (pt.t_smp < predStart || pt.t_smp > predEnd) continue;
    if (!isValidF0Hz(pt.f0_hz)) continue;
    const t_smp = Math.max(targetStart, Math.min(targetEnd, Math.round(mapPiecewiseTime(cleanWarp, pt.t_smp))));
    const prev = mapped[mapped.length - 1];
    if (prev && prev.t_smp === t_smp) {
      prev.f0_hz = pt.f0_hz;
    } else {
      mapped.push({ t_smp, f0_hz: pt.f0_hz });
    }
  }

  if (!mapped.length) return [];
  // Clamp pin endpoints to the run's own [targetStart, targetEnd] without leaking into neighbors.
  const first = mapped[0];
  const last = mapped[mapped.length - 1];
  const out: F0PinPoint[] = [
    ...(first.t_smp > targetStart ? [{ t_smp: targetStart, f0_hz: first.f0_hz }] : []),
    ...mapped,
    ...(last.t_smp < targetEnd ? [{ t_smp: targetEnd, f0_hz: last.f0_hz }] : []),
  ];
  return out.length >= 2 ? out : [];
}

export interface ProsodyDurationRowInput {
  sourceWord?: string;
  explicitAnnotation?: string;
  syllableIndex?: number;
  syllableCount?: number;
}

/**
 * Map `Text2Prosody-Lite` word/syllable durations onto `runRows`, distributing word-level
 * durations across multi-syllable English words proportionally to `naturalWeightsMs`.
 */
export function mapProsodyRunDurationsMs(
  runRows: readonly ProsodyDurationRowInput[],
  predicted: {
    syllableOrder: readonly string[];
    syllables: Readonly<Record<string, Pick<Syllable, 'start_smp' | 'end_smp'>>>;
  },
  naturalWeightsMs?: readonly number[],
): number[] | null {
  if (!runRows.length || predicted.syllableOrder.length === 0) return null;
  const predSyls = predicted.syllableOrder
    .map((id) => predicted.syllables[id])
    .filter((s): s is Pick<Syllable, 'start_smp' | 'end_smp'> => Boolean(s && s.end_smp > s.start_smp));
  if (predSyls.length !== predicted.syllableOrder.length) return null;

  if (predSyls.length === runRows.length) {
    return predSyls.map((s) => Math.max(15, Math.round(samplesToMs(s.end_smp - s.start_smp))));
  }

  const groups: number[][] = [];
  for (let i = 0; i < runRows.length; i++) {
    const row = runRows[i];
    const prev = i > 0 ? runRows[i - 1] : undefined;
    const isContinuation =
      Boolean(row.sourceWord) &&
      typeof row.syllableIndex === 'number' &&
      row.syllableIndex > 0 &&
      prev?.sourceWord === row.sourceWord;
    if (isContinuation && groups.length > 0) {
      groups[groups.length - 1].push(i);
    } else {
      groups.push([i]);
    }
  }

  if (groups.length !== predSyls.length) return null;

  const out = new Array<number>(runRows.length);
  for (let g = 0; g < groups.length; g++) {
    const indices = groups[g];
    const wordMs = Math.max(15 * indices.length, Math.round(samplesToMs(predSyls[g].end_smp - predSyls[g].start_smp)));
    if (indices.length === 1) {
      out[indices[0]] = wordMs;
      continue;
    }
    const weights = indices.map((idx) => Math.max(1, naturalWeightsMs?.[idx] ?? 100));
    const weightSum = weights.reduce((a, b) => a + b, 0) || indices.length;
    let remaining = wordMs;
    for (let k = 0; k < indices.length; k++) {
      const targetIdx = indices[k];
      if (k === indices.length - 1) {
        out[targetIdx] = Math.max(15, remaining);
      } else {
        const minTail = 15 * (indices.length - 1 - k);
        const share = Math.max(15, Math.min(remaining - minTail, Math.round((wordMs * weights[k]) / weightSum)));
        out[targetIdx] = share;
        remaining -= share;
      }
    }
  }
  return out;
}

/**
 * Map per-phoneme natural durations (ms) from a `Text2Prosody-Lite` run onto `runRows`
 * when a predicted syllable's phoneme count matches the row's phoneme list.
 */
export function mapProsodyRunPhoneDurationsMs(
  runRows: readonly (ProsodyDurationRowInput & { phonemeCount: number })[],
  predicted: {
    syllableOrder: readonly string[];
    syllables: Readonly<Record<string, Pick<Syllable, 'segments'>>>;
  },
): Array<number[] | undefined> | null {
  if (!runRows.length || predicted.syllableOrder.length === 0) return null;
  const predSyls = predicted.syllableOrder
    .map((id) => predicted.syllables[id])
    .filter((s): s is Pick<Syllable, 'segments'> => Boolean(s && s.segments?.length));
  if (predSyls.length !== predicted.syllableOrder.length) return null;

  const out: Array<number[] | undefined> = new Array(runRows.length).fill(undefined);
  if (predSyls.length === runRows.length) {
    for (let i = 0; i < runRows.length; i++) {
      const segs = predSyls[i].segments;
      if (segs.length === runRows[i].phonemeCount) {
        out[i] = segs.map((seg) => Math.max(12, Math.round(samplesToMs(seg.end_smp - seg.start_smp))));
      }
    }
    return out;
  }

  // Group multi-syllable words and slice predicted word segments sequentially when total phone counts match.
  const groups: number[][] = [];
  for (let i = 0; i < runRows.length; i++) {
    const row = runRows[i];
    const prev = i > 0 ? runRows[i - 1] : undefined;
    const isContinuation =
      Boolean(row.sourceWord) &&
      typeof row.syllableIndex === 'number' &&
      row.syllableIndex > 0 &&
      prev?.sourceWord === row.sourceWord;
    if (isContinuation && groups.length > 0) {
      groups[groups.length - 1].push(i);
    } else {
      groups.push([i]);
    }
  }
  if (groups.length !== predSyls.length) return null;

  for (let g = 0; g < groups.length; g++) {
    const indices = groups[g];
    const segs = predSyls[g].segments;
    const totalPhones = indices.reduce((sum, idx) => sum + runRows[idx].phonemeCount, 0);
    if (segs.length !== totalPhones) continue;
    let cursor = 0;
    for (const idx of indices) {
      const cnt = runRows[idx].phonemeCount;
      out[idx] = segs
        .slice(cursor, cursor + cnt)
        .map((seg) => Math.max(12, Math.round(samplesToMs(seg.end_smp - seg.start_smp))));
      cursor += cnt;
    }
  }
  return out;
}

/**
 * Extract predicted inter-syllable micro-pauses (ms) after each row in `runRows` from a
 * `Text2Prosody-Lite` prediction (measuring silence gaps `nextSyl.start_smp - curSyl.end_smp`).
 */
export function mapProsodyRunTrailingPausesMs(
  runRows: readonly ProsodyDurationRowInput[],
  predicted: {
    syllableOrder: readonly string[];
    syllables: Readonly<Record<string, Pick<Syllable, 'start_smp' | 'end_smp'>>>;
  },
): number[] | null {
  if (!runRows.length || predicted.syllableOrder.length === 0) return null;
  const predSyls = predicted.syllableOrder
    .map((id) => predicted.syllables[id])
    .filter((s): s is Pick<Syllable, 'start_smp' | 'end_smp'> => Boolean(s && s.end_smp > s.start_smp));
  if (predSyls.length !== predicted.syllableOrder.length) return null;

  const out = new Array<number>(runRows.length).fill(0);
  if (predSyls.length === runRows.length) {
    for (let i = 0; i + 1 < predSyls.length; i++) {
      const gapMs = Math.round(samplesToMs(Math.max(0, predSyls[i + 1].start_smp - predSyls[i].end_smp)));
      out[i] = gapMs >= 25 ? gapMs : 0;
    }
    return out;
  }

  const groups: number[][] = [];
  for (let i = 0; i < runRows.length; i++) {
    const row = runRows[i];
    const prev = i > 0 ? runRows[i - 1] : undefined;
    const isContinuation =
      Boolean(row.sourceWord) &&
      typeof row.syllableIndex === 'number' &&
      row.syllableIndex > 0 &&
      prev?.sourceWord === row.sourceWord;
    if (isContinuation && groups.length > 0) {
      groups[groups.length - 1].push(i);
    } else {
      groups.push([i]);
    }
  }
  if (groups.length !== predSyls.length) return null;
  for (let g = 0; g + 1 < groups.length; g++) {
    const gapMs = Math.round(samplesToMs(Math.max(0, predSyls[g + 1].start_smp - predSyls[g].end_smp)));
    const lastIdx = groups[g][groups[g].length - 1];
    out[lastIdx] = gapMs >= 25 ? gapMs : 0;
  }
  return out;
}

/**
 * Emit 2 plateau/contour F0 knots per voiced Japanese mora so Tokyo H↘ drops execute across the
 * mora boundary instead of smearing linearly from nucleus midpoint, and skip voiceless moras.
 */
function buildJapaneseMoraPitchPoints(
  syllableOrder: readonly string[],
  syllables: Readonly<Record<string, Syllable>>,
  moras: readonly JapaneseAccentMora[],
  baseF0Hz: number,
): F0PinPoint[] {
  const points: F0PinPoint[] = [];
  for (let idx = 0; idx < syllableOrder.length; idx++) {
    const syl = syllables[syllableOrder[idx]];
    const mora = moras[idx];
    if (!syl || !mora) continue;
    const voicedSegs = syl.segments.filter(
      (seg) => seg.role !== 'rest' && seg.ipa !== 'sil' && isSegmentVoicedAt(seg, Math.max(seg.start_smp, seg.end_smp - 1)),
    );
    if (!voicedSegs.length) continue;
    const nuc = syl.segments[syl.nucleus_index];
    const spanStart = nuc && isSegmentVoicedAt(nuc, Math.max(nuc.start_smp, nuc.end_smp - 1))
      ? nuc.start_smp
      : voicedSegs[0].start_smp;
    const spanEnd = nuc && isSegmentVoicedAt(nuc, Math.max(nuc.start_smp, nuc.end_smp - 1))
      ? nuc.end_smp
      : voicedSegs[voicedSegs.length - 1].end_smp;
    const span = Math.max(2, spanEnd - spanStart);
    const tEarly = spanStart + Math.round(span * 0.15);
    const tLate = Math.max(tEarly + 1, spanStart + Math.round(span * (mora.tone.includes('↘') ? 0.78 : 0.82)));
    let stEarly = mora.pitchSt;
    let stLate = mora.pitchSt;
    if (mora.tone.includes('↘')) {
      stEarly = mora.pitchSt + 0.25;
      stLate = mora.pitchSt;
    } else if (mora.tone.includes('↗')) {
      stEarly = mora.pitchSt - 2.6;
      stLate = mora.pitchSt;
    }
    const f0Early = Math.round(stToHz(stEarly, baseF0Hz) * 10) / 10;
    const f0Late = Math.round(stToHz(stLate, baseF0Hz) * 10) / 10;
    if (isValidF0Hz(f0Early)) points.push({ t_smp: tEarly, f0_hz: f0Early });
    if (isValidF0Hz(f0Late) && tLate > tEarly) points.push({ t_smp: tLate, f0_hz: f0Late });
    if (syl.targets[0]?.candidates?.default) {
      syl.targets[0].candidates.default.b_end_st = mora.pitchSt;
    }
  }
  return points;
}

export async function buildJapaneseAccentClipData(
  text: string,
  speaker: string,
  rateScale = 1,
  baseF0 = 165,
  poseSetId?: string,
  useNeuralProsody = textProsodyEnabled.value,
): Promise<{
  syllableOrder: string[];
  syllables: Record<string, Syllable>;
  totalSmp: number;
  pitch: F0PinPoint[];
  dictionaryHits: number;
  warnings: string[];
  prosodySource: 'neural_ja' | 'hybrid_dur' | 'rule';
}> {
  const plan = await analyzeJapaneseAccent(text);
  if (!plan.moras.length) throw new Error('日语重音词典未解析出可用音拍');

  const safeScale = Number.isFinite(rateScale) && rateScale > 0 ? rateScale : 1;
  const baseCheck = assertValidF0Hz(
    'ja.base_f0_hz',
    baseF0,
    `日语高低重音基准基频 ${baseF0} Hz 须为正有限值 (> 0 Hz)`,
  );
  if (!baseCheck.ok) {
    const err = new Error(baseCheck.error.hint) as Error & { code?: string; detail?: unknown };
    err.code = baseCheck.error.code;
    err.detail = baseCheck.error;
    throw err;
  }
  const safeBaseF0 = baseCheck.value;

  // Prefer Text2Prosody neural durations & native Japanese pitch-accent contours when available.
  if (useNeuralProsody) {
    try {
      const jaMoras: JapaneseProsodyMoraInput[] = plan.moras.map((mora) => {
        const phones = splitIpaToPhonemes(mora.ipa);
        return {
          text: mora.text,
          ipa: (phones.length ? phones : ['a']).join(' '),
          tone: mora.tone,
          pause_ms: mora.pauseMs,
          phrase_end: Boolean(mora.phraseEnd),
          accent_phrase_end: Boolean(mora.accentPhraseEnd),
          is_question: Boolean(mora.isQuestion),
        };
      });
      const predicted = await predictSpeechProsody(text, speaker, safeScale, 'ja', safeBaseF0, {
        jaMoras,
        poseSetId,
      });
      if (predicted.syllableOrder.length === plan.moras.length) {
        if (!predicted.jaAccentNative) {
          // Web 4 MB Text2Prosody-Lite has no Japanese training; clamp over-lengthened final short moras.
          const lastId = predicted.syllableOrder[predicted.syllableOrder.length - 1];
          const lastSyl = predicted.syllables[lastId];
          const maxTailSmp = msToSamples(Math.round(195 * safeScale));
          if (lastSyl && !lastSyl.ipa.some((p) => p.includes('ː')) && (lastSyl.end_smp - lastSyl.start_smp) > maxTailSmp) {
            const origTailSpan = lastSyl.end_smp - lastSyl.start_smp;
            const nextTailEnd = lastSyl.start_smp + maxTailSmp;
            const scale = maxTailSmp / Math.max(1, origTailSpan);
            let cur = lastSyl.start_smp;
            lastSyl.segments.forEach((seg, segIdx) => {
              const sDur = segIdx === lastSyl.segments.length - 1
                ? Math.max(1, nextTailEnd - cur)
                : Math.max(msToSamples(12), Math.round((seg.end_smp - seg.start_smp) * scale));
              seg.start_smp = cur;
              seg.end_smp = Math.min(nextTailEnd, cur + sDur);
              cur = seg.end_smp;
            });
            lastSyl.end_smp = nextTailEnd;
            lastSyl.targets.forEach((t) => {
              t.start_smp = Math.max(lastSyl.start_smp, Math.min(lastSyl.end_smp - 1, t.start_smp));
              t.end_smp = lastSyl.end_smp;
            });
            predicted.totalSmp = Math.max(nextTailEnd + msToSamples(Math.round(70 * safeScale)), nextTailEnd);
          }
        }
        predicted.syllableOrder.forEach((sid, idx) => {
          const syl = predicted.syllables[sid];
          const mora = plan.moras[idx];
          if (!syl || !mora) return;
          syl.tone_levels = mora.tone;
        });
        const hybridPitch = predicted.jaAccentNative
          ? []
          : buildJapaneseMoraPitchPoints(predicted.syllableOrder, predicted.syllables, plan.moras, safeBaseF0);
        const usePitch = predicted.jaAccentNative && predicted.pitch.length >= 2
          ? predicted.pitch
          : holdProsodyPinEnds(hybridPitch, predicted.totalSmp);
        return {
          syllableOrder: predicted.syllableOrder,
          syllables: predicted.syllables,
          totalSmp: predicted.totalSmp,
          pitch: usePitch,
          dictionaryHits: plan.dictionaryHits,
          warnings: plan.warnings,
          prosodySource: predicted.jaAccentNative ? 'neural_ja' : 'hybrid_dur',
        };
      }
    } catch {
      /* Gracefully fall back to the dictionary rule contour when Text2Prosody is unloaded or offline. */
    }
  }
  const moraMs = Math.max(65, Math.round(145 * safeScale));

  const syllableOrder: string[] = [];
  const syllables: Record<string, Syllable> = {};
  let cursorSmp = msToSamples(Math.round(50 * safeScale));

  plan.moras.forEach((mora, idx) => {
    const id = `ja_${String(idx + 1).padStart(2, '0')}`;
    const phones = splitIpaToPhonemes(mora.ipa);
    const safePhones = phones.length ? phones : ['a'];
    const durSmp = msToSamples(moraMs);
    const startSmp = cursorSmp;
    const endSmp = startSmp + durSmp;

    const segments = buildSegmentsForSyllable(id, safePhones, startSmp, endSmp, speaker, poseSetId);
    const nucleus = Math.max(0, segments.findIndex((seg) => seg.role === 'nucleus'));
    const rawHz = stToHz(mora.pitchSt, safeBaseF0);
    const f0Hz = Math.round(rawHz * 10) / 10;
    const moraCheck = assertValidF0Hz(
      `ja.moras[${idx}].f0_hz`,
      f0Hz,
      `日语高低重音音拍「${mora.text}」基频 ${f0Hz} Hz 须为正有限值 (> 0 Hz)`,
    );
    if (!moraCheck.ok) {
      const err = new Error(moraCheck.error.hint) as Error & { code?: string; detail?: unknown };
      err.code = moraCheck.error.code;
      err.detail = moraCheck.error;
      throw err;
    }

    syllableOrder.push(id);
    syllables[id] = {
      id,
      text: mora.text,
      ipa: safePhones,
      nucleus_index: nucleus,
      start_smp: startSmp,
      end_smp: endSmp,
      tone_levels: mora.tone,
      anchor: { policy: 'speech_timing', lead_ms: null, bias_ms: 0 },
      segments,
      targets: [
        {
          id: `${id}_t0`,
          span_id: id,
          start_smp: startSmp,
          end_smp: endSmp,
          voiced: true,
          candidates: {
            default: {
              m_st_per_s: 0,
              b_end_st: hzToSt(f0Hz, safeBaseF0),
              lambda_per_s: 36,
              source: 'default',
            },
          },
        },
      ],
      overrides: {
        poses: [],
        f0_resid: [],
        pressure: [
          { u: 0, pressure_pa: 640 },
          { u: 0.35, pressure_pa: 840 },
          { u: 0.85, pressure_pa: 760 },
          { u: 1, pressure_pa: 500 },
        ],
        glottis: [{ u0: 0, u1: 1, preset: 'modal', blend: 1 }],
      },
    };

    cursorSmp = endSmp + (mora.pauseMs > 0 ? msToSamples(Math.round(mora.pauseMs * safeScale)) : 0);
  });

  const totalSmp = cursorSmp + msToSamples(Math.round(70 * safeScale));
  const pitch = buildJapaneseMoraPitchPoints(syllableOrder, syllables, plan.moras, safeBaseF0);
  return {
    syllableOrder,
    syllables,
    totalSmp,
    pitch: holdProsodyPinEnds(pitch, totalSmp),
    dictionaryHits: plan.dictionaryHits,
    warnings: plan.warnings,
    prosodySource: 'rule',
  };
}
