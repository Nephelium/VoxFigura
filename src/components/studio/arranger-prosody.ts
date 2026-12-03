import { msToSamples, samplesToMs, type SegmentAnchor, type StopTiming } from '@vocalcut/core';
import { analyzeJapaneseAccent, type LyricsLanguage } from '@vocalcut/g2p';
import { splitIpaToPhonemes } from '@/components/research/research-utils';
import { phoneTraits } from '@/data/ipa-segments';
import {
  predictSpeechProsody,
  supportsProsodyText,
  textProsodyEnabled,
  type JapaneseProsodyMoraInput,
} from '@/data/prosody-model';
import { speechPhoneDurations, speechStopTiming } from '@/data/speech-timing';

export interface PredictedPhoneDurations {
  ipa: string;
  durationsMs: number[];
  bpm?: number;
}

export interface ArrangerProsodyRowCandidate {
  char: string;
  ipa: string;
  language?: string;
  breath?: boolean;
  clClosure?: boolean;
  instrumental?: boolean;
  sourceWord?: string;
  syllableIndex?: number;
  syllableCount?: number;
}

export interface ArrangerProsodyRowPatch {
  tone?: string;
  preferredSmp: number;
  predictedPhoneMs: PredictedPhoneDurations;
}

const REFERENCE_SPEECH_BPM = 108;

/** Map musical BPM to a Text2Prosody speed_scale (108 BPM = 1.0x natural speaking pace). */
export function bpmToProsodySpeedScale(bpm?: number): number {
  if (typeof bpm !== 'number' || !Number.isFinite(bpm) || bpm <= 0) return 1.0;
  return Math.max(0.55, Math.min(1.8, Math.round((bpm / REFERENCE_SPEECH_BPM) * 100) / 100));
}

function sameWord(text: string): string {
  return text.normalize('NFC').toLocaleLowerCase();
}

function findNucleusIndex(phones: readonly string[]): number {
  const traits = phones.map(phoneTraits);
  let nuc = traits.findIndex((t) => t.syllabic);
  if (nuc < 0) nuc = traits.findIndex((t) => t.vowel && !t.nonSyllabic);
  if (nuc < 0) nuc = phones.length > 1 ? 1 : 0;
  return Math.max(0, Math.min(phones.length - 1, nuc));
}

function distributeTotalMs(totalMs: number, weights: readonly number[], minFloorMs = 15): number[] {
  if (!weights.length) return [];
  const safeTotal = Math.max(minFloorMs * weights.length, Math.round(totalMs));
  const wSum = weights.reduce((acc, w) => acc + Math.max(1, w), 0) || weights.length;
  const out = weights.map((w) => Math.max(minFloorMs, Math.round((safeTotal * Math.max(1, w)) / wSum)));
  let diff = safeTotal - out.reduce((a, b) => a + b, 0);
  if (diff !== 0) {
    const widest = out.indexOf(Math.max(...out));
    out[widest] = Math.max(minFloorMs, out[widest] + diff);
  }
  return out;
}

/**
 * Align Text2Prosody predicted segment durations onto a target row's IPA phone list.
 * Preserves 1:1 per-phone model durations when phone counts match, and transfers
 * onset/nucleus/coda budgets cleanly when G2P transcription standards split diphthongs differently.
 */
export function alignPredictedPhonesToRow(
  predSegments: readonly Pick<SegmentAnchor, 'ipa' | 'role' | 'start_smp' | 'end_smp'>[],
  rowPhones: readonly string[],
): number[] {
  if (!rowPhones.length) return [];
  const predMs = predSegments.map((seg) => Math.max(12, Math.round(samplesToMs(seg.end_smp - seg.start_smp))));
  if (!predMs.length) {
    return speechPhoneDurations(rowPhones).map((ms) => Math.max(15, Math.round(ms * 0.78)));
  }
  if (predMs.length === rowPhones.length) {
    return predMs;
  }

  const predNucIdx = Math.max(0, predSegments.findIndex((seg) => seg.role === 'nucleus'));
  const predOnsetMs = predMs.slice(0, predNucIdx).reduce((a, b) => a + b, 0);
  const predNucMs = predMs[predNucIdx] ?? 0;
  const predCodaMs = predMs.slice(predNucIdx + 1).reduce((a, b) => a + b, 0);
  const predTotalMs = predOnsetMs + predNucMs + predCodaMs;

  const rowNucIdx = findNucleusIndex(rowPhones);
  const priors = speechPhoneDurations(rowPhones);
  const onsetPriors = priors.slice(0, rowNucIdx);
  const codaPriors = priors.slice(rowNucIdx + 1);

  let targetOnset = onsetPriors.length ? (predOnsetMs > 0 ? predOnsetMs : Math.round(predTotalMs * 0.28)) : 0;
  let targetCoda = codaPriors.length ? (predCodaMs > 0 ? predCodaMs : Math.round(predTotalMs * 0.22)) : 0;
  const minNuc = 35;
  if (targetOnset + targetCoda + minNuc > predTotalMs) {
    const budget = Math.max(15 * (onsetPriors.length + codaPriors.length), predTotalMs - minNuc);
    const edgeSum = Math.max(1, targetOnset + targetCoda);
    targetOnset = onsetPriors.length ? Math.round((budget * targetOnset) / edgeSum) : 0;
    targetCoda = codaPriors.length ? Math.max(15 * codaPriors.length, budget - targetOnset) : 0;
  }
  const targetNuc = Math.max(minNuc, predTotalMs - targetOnset - targetCoda);

  return [
    ...distributeTotalMs(targetOnset, onsetPriors, 15),
    targetNuc,
    ...distributeTotalMs(targetCoda, codaPriors, 15),
  ];
}

/**
 * Query Text2Prosody-Lite (ZH/EN/JA) at the active BPM pace and return per-row
 * syllable totals plus per-phoneme natural durations for arranger singing.
 */
export async function predictArrangerPhoneDurations(
  rows: readonly ArrangerProsodyRowCandidate[],
  text: string,
  speaker: string,
  options?: {
    bpm?: number;
    primaryLang?: LyricsLanguage;
  },
): Promise<Map<number, ArrangerProsodyRowPatch>> {
  const patches = new Map<number, ArrangerProsodyRowPatch>();
  if (!textProsodyEnabled.value || !rows.length || !text.trim()) return patches;

  const primaryLang = options?.primaryLang;
  const hasKana = /[\p{Script=Hiragana}\p{Script=Katakana}]/u.test(text);
  const isJa = primaryLang === 'ja' || (hasKana && primaryLang !== 'zh' && primaryLang !== 'en');
  if (!isJa && primaryLang && primaryLang !== 'zh' && primaryLang !== 'en') return patches;

  const safeBpm = typeof options?.bpm === 'number' && Number.isFinite(options.bpm) && options.bpm > 0
    ? options.bpm
    : REFERENCE_SPEECH_BPM;
  const speedScale = bpmToProsodySpeedScale(safeBpm);

  try {
    let prediction: Awaited<ReturnType<typeof predictSpeechProsody>>;
    if (isJa) {
      const plan = await analyzeJapaneseAccent(text);
      if (!plan.moras.length) return patches;
      const jaMoras: JapaneseProsodyMoraInput[] = plan.moras.map((mora) => {
        const phones = splitIpaToPhonemes(mora.ipa);
        return {
          text: mora.text,
          ipa: (phones.length ? phones : ['a']).join(' '),
          tone: mora.tone,
          pause_ms: mora.pauseMs,
          phrase_end: Boolean(mora.phraseEnd),
          is_question: Boolean(mora.isQuestion),
        };
      });
      prediction = await predictSpeechProsody(text, speaker, 1, 'ja', undefined, { speedScale, jaMoras });
    } else {
      if (!supportsProsodyText(text)) return patches;
      const reqLang: 'auto' | 'zh' | 'en' =
        primaryLang === 'zh' ? 'zh' : primaryLang === 'en' ? 'en' : 'auto';
      prediction = await predictSpeechProsody(text, speaker, 1, reqLang, undefined, { speedScale });
    }

    const predSyls = prediction.syllableOrder
      .map((id) => prediction.syllables[id])
      .filter((s): s is NonNullable<typeof s> => Boolean(s));
    if (!predSyls.length) return patches;

    // 1:1 syllable alignment (standard for Chinese, Japanese moras, and single-syllable English)
    const exactMatch =
      predSyls.length === rows.length &&
      (isJa || predSyls.every((syl, idx) => sameWord(syl.text) === sameWord(rows[idx].char)));
    if (exactMatch) {
      rows.forEach((row, idx) => {
        if (row.breath || row.clClosure || row.instrumental) return;
        const syl = predSyls[idx];
        const rowPhones = splitIpaToPhonemes(row.ipa);
        if (!rowPhones.length) return;
        const durationsMs = alignPredictedPhonesToRow(syl.segments, rowPhones);
        patches.set(idx, {
          tone: syl.tone_levels,
          preferredSmp: Math.max(msToSamples(40), syl.end_smp - syl.start_smp),
          predictedPhoneMs: { ipa: row.ipa, durationsMs, bpm: safeBpm },
        });
      });
      return patches;
    }

    // Word-grouped alignment (multi-syllable English words split across multiple lyric rows)
    const groups: number[][] = [];
    for (let i = 0; i < rows.length; i++) {
      const row = rows[i];
      const prev = i > 0 ? rows[i - 1] : undefined;
      const isCont =
        Boolean(row.sourceWord) &&
        typeof row.syllableIndex === 'number' &&
        row.syllableIndex > 0 &&
        prev?.sourceWord === row.sourceWord;
      if (isCont && groups.length > 0) {
        groups[groups.length - 1].push(i);
      } else {
        groups.push([i]);
      }
    }
    if (groups.length === predSyls.length) {
      for (let g = 0; g < groups.length; g++) {
        const indices = groups[g];
        const syl = predSyls[g];
        const rowPhoneLists = indices.map((idx) => splitIpaToPhonemes(rows[idx].ipa));
        const totalPhones = rowPhoneLists.reduce((sum, list) => sum + list.length, 0);
        if (!totalPhones) continue;
        const alignedWordMs = alignPredictedPhonesToRow(
          syl.segments,
          rowPhoneLists.flat(),
        );
        let cursor = 0;
        for (let k = 0; k < indices.length; k++) {
          const rowIdx = indices[k];
          const row = rows[rowIdx];
          const cnt = rowPhoneLists[k].length;
          const sliceMs = alignedWordMs.slice(cursor, cursor + cnt);
          cursor += cnt;
          if (!cnt || row.breath || row.clClosure || row.instrumental) continue;
          const sumMs = sliceMs.reduce((a, b) => a + b, 0);
          patches.set(rowIdx, {
            tone: syl.tone_levels,
            preferredSmp: msToSamples(Math.max(40, sumMs)),
            predictedPhoneMs: { ipa: row.ipa, durationsMs: sliceMs, bpm: safeBpm },
          });
        }
      }
    }
  } catch {
    /* Gracefully fall back to rule durations when Text2Prosody is unavailable. */
  }
  return patches;
}

export interface ResolvedArrangerTiming {
  segments: Array<{
    id: string;
    ipa: string;
    role: SegmentAnchor['role'];
    voiced: boolean;
    preferred_ms: number;
    min_ms?: number;
    stop_timing?: StopTiming;
  }>;
  lead_ms: number | null;
}

/**
 * Compute per-phoneme `preferred_ms`, `min_ms`, `stop_timing`, and onset `lead_ms`
 * for an arranger singing syllable using Text2Prosody natural durations (or acoustic priors).
 */
export function resolveArrangerSegmentTiming(params: {
  poses: readonly SegmentAnchor[];
  spanMs: number;
  bpm: number;
  breath: boolean;
  anticipates: boolean;
  leadMs: number;
  userRatios?: readonly number[];
  predictedPhoneMs?: PredictedPhoneDurations;
  rowIpa: string;
}): ResolvedArrangerTiming {
  const { poses, spanMs, bpm, breath, anticipates, leadMs, userRatios, predictedPhoneMs, rowIpa } = params;
  const hasRatios = Boolean(userRatios && userRatios.length === poses.length);
  if (hasRatios) {
    return {
      segments: poses.map((phone, pIdx) => ({
        id: phone.id,
        ipa: phone.ipa,
        role: phone.role,
        voiced: breath ? false : phone.voiced,
        preferred_ms: Math.max(20, Math.round(spanMs * userRatios![pIdx])),
        stop_timing: breath ? undefined : phone.stop_timing,
      })),
      lead_ms: anticipates ? leadMs : null,
    };
  }

  const safeBpm = Number.isFinite(bpm) && bpm > 0 ? bpm : REFERENCE_SPEECH_BPM;
  const hasPredicted =
    !breath &&
    Boolean(predictedPhoneMs) &&
    predictedPhoneMs!.ipa === rowIpa &&
    predictedPhoneMs!.durationsMs.length === poses.length;

  let naturalMs: number[];
  if (hasPredicted) {
    const predBpm = predictedPhoneMs!.bpm && predictedPhoneMs!.bpm > 0 ? predictedPhoneMs!.bpm : REFERENCE_SPEECH_BPM;
    const tempoRatio = Math.max(0.65, Math.min(1.55, predBpm / safeBpm));
    naturalMs = predictedPhoneMs!.durationsMs.map((ms) => Math.max(15, Math.round(ms * tempoRatio)));
  } else {
    const phones = poses.map((p) => p.ipa);
    const tempoRatio = Math.max(0.65, Math.min(1.55, REFERENCE_SPEECH_BPM / safeBpm));
    naturalMs = speechPhoneDurations(phones).map((ms) => Math.max(15, Math.round(ms * 0.78 * tempoRatio)));
  }

  let onsetNaturalSum = 0;
  const segments = poses.map((phone, pIdx) => {
    const nat = naturalMs[pIdx] ?? 80;
    const traits = phoneTraits(phone.ipa);
    if (breath) {
      return {
        id: phone.id,
        ipa: phone.ipa,
        role: phone.role,
        voiced: false,
        preferred_ms: phone.role === 'onset' ? 35 : 140,
        stop_timing: undefined,
      };
    }

    if (phone.role === 'onset') {
      const pref = Math.max(20, Math.min(165, nat));
      onsetNaturalSum += pref;
      const stopTiming = traits.stop || phone.stop_timing
        ? speechStopTiming(phone.ipa, pref)
        : undefined;
      const minMs = stopTiming
        ? stopTiming.closure_ms + stopTiming.release_ms + (stopTiming.aspiration_ms > 0 ? 5 : 0)
        : Math.max(20, Math.min(pref, Math.round(pref * 0.48)));
      return {
        id: phone.id,
        ipa: phone.ipa,
        role: phone.role,
        voiced: phone.voiced,
        preferred_ms: pref,
        min_ms: stopTiming ? undefined : minMs,
        stop_timing: stopTiming,
      };
    }

    if (phone.role === 'coda') {
      const pref = Math.max(28, Math.min(130, nat));
      const stopTiming = traits.stop || phone.stop_timing
        ? speechStopTiming(phone.ipa, pref)
        : undefined;
      const minMs = Math.max(22, Math.min(pref, Math.round(pref * 0.50)));
      return {
        id: phone.id,
        ipa: phone.ipa,
        role: phone.role,
        voiced: phone.voiced,
        preferred_ms: pref,
        min_ms: stopTiming ? undefined : minMs,
        stop_timing: stopTiming,
      };
    }

    // Nucleus absorbs musical sustain; keep its natural preference bounded sensibly.
    const pref = Math.max(60, Math.min(180, nat));
    return {
      id: phone.id,
      ipa: phone.ipa,
      role: phone.role,
      voiced: phone.voiced,
      preferred_ms: pref,
      min_ms: Math.max(40, Math.min(pref, Math.round(pref * 0.55))),
      stop_timing: undefined,
    };
  });

  // When natural prosody durations exist, let single-onset anticipation match the predicted onset length
  // (bounded reasonably so long aspirated affricates get space while short unaspirated stops stay crisp).
  const effectiveLeadMs = !anticipates
    ? null
    : onsetNaturalSum > 0
      ? Math.max(20, Math.min(Math.max(leadMs, 145), Math.round(onsetNaturalSum)))
      : leadMs;

  return { segments, lead_ms: effectiveLeadMs };
}
