import { msToSamples, samplesToMs, type SegmentAnchor, type StopTiming } from '@vocalcut/core';
import { analyzeJapaneseAccent, type LyricsLanguage } from '@vocalcut/g2p';
import { findSyllableNucleusIndex, splitIpaToPhonemes } from '@/components/research/research-utils';
import { normalizedPhone, phoneTraits } from '@/data/ipa-segments';
import {
  predictSpeechProsody,
  supportsProsodyText,
  textProsodyEnabled,
  type JapaneseProsodyMoraInput,
} from '@/data/prosody-model';
import { speechPhoneDurations, speechStopTiming } from '@/data/speech-timing';
import {
  computeConsonantFloorTargetMs,
  isAspiratedOrFricativeSegment,
  isConsonantFloorActive,
  type ConsonantFloorConfig,
} from '@/data/consonant-timing';
import {
  DEFAULT_CONSONANT_LEAD_POLICY,
  matchesConsonantLeadPolicy,
  resolveConsonantLeadPolicy,
  type ConsonantLeadPolicy,
} from './arranger-consonant-lead';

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
  return findSyllableNucleusIndex(phones);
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
  if (rows.some((r) =>
    !r.breath && !r.clClosure && !r.instrumental && (
      r.language === 'ltc'
      || r.language === 'yue'
      || r.language === 'ko'
      || r.language === 'es'
      || (r.language === 'ipa' && /\p{Script=Han}/u.test(r.char))
    )
  )) {
    return patches;
  }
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
    preserve_preferred_ms?: boolean;
    stop_timing?: StopTiming;
  }>;
  lead_ms: number | null;
  /** Number of contiguous leading voiceless onset segments placed before the beat anchor (`0..nucIdx`). */
  pre_beat_count: number;
}

/**
 * Return true iff an onset segment matches the active consonant pre-beat policy
 * (defaulting to strictly voiceless onsets when `policy` is omitted).
 */
export function isPreBeatOnsetSegment(
  phone: Pick<SegmentAnchor, 'ipa' | 'role' | 'voiced'>,
  policy: Readonly<ConsonantLeadPolicy> = DEFAULT_CONSONANT_LEAD_POLICY,
): boolean {
  return matchesConsonantLeadPolicy(phone, policy);
}

/**
 * Count the contiguous leading onset prefix (before `nucIdx`) that may anticipate
 * before the musical beat under the active pre-beat policy.
 * When `policy` is omitted and `leadEnabled` is true, only strictly voiceless onsets
 * anticipate while medials (`w/j/ɥ/i/u/y`) and voiced consonants start on the beat.
 */
export function countPreBeatOnsetSegments(
  poses: readonly Pick<SegmentAnchor, 'ipa' | 'role' | 'voiced'>[],
  leadEnabled: boolean,
  breath = false,
  policy?: Partial<ConsonantLeadPolicy> | null,
): number {
  if (!leadEnabled || breath) return 0;
  const effectivePolicy = resolveConsonantLeadPolicy(leadEnabled, policy);
  let nucIdx = poses.findIndex((p) => p.role === 'nucleus');
  if (nucIdx < 0) nucIdx = 0;
  let count = 0;
  while (count < nucIdx && isPreBeatOnsetSegment(poses[count], effectivePolicy)) count++;
  return count;
}

const SINGING_GLIDES = new Set(['j', 'w', 'ɥ', 'ɰ', 'ʋ']);

function isGlidePhone(ipa: string, traits: ReturnType<typeof phoneTraits>): boolean {
  return traits.nonSyllabic || SINGING_GLIDES.has(traits.base);
}

export type ArrangerCodaClass = 'stop' | 'open_glide' | 'nasal' | 'sonorant' | 'fricative';

/**
 * Classify a syllable coda phoneme for singing duration allocation:
 *  - `'stop'`       : entering-tone / oral or glottal stop codas (`-p̚/-t̚/-k̚/-q̚/-ʔ`, plain stops, excluding affricates)
 *  - `'open_glide'` : open-rime / diphthong vowel & glide offglides (`-i/-u/-ɪ/-ʊ/-y/-j/-w/-ɥ/-ɰ/...`)
 *  - `'nasal'`      : resonant nasal codas (`-m/-n/-ŋ/-ɲ/-ɳ/-ȵ/-ɴ/-ɱ`)
 *  - `'sonorant'`   : liquids, rhotics & lowered approximant codas (`-l/-r/-ɹ/-ɻ/...`)
 *  - `'fricative'`  : fricative & affricate codas (`-s/-h/-z/-f/-ʃ/...`)
 */
export function classifyArrangerCoda(ipa: string): ArrangerCodaClass {
  const traits = phoneTraits(ipa);
  if (traits.stop && !traits.affricate) return 'stop';
  if (traits.vowel || isGlidePhone(ipa, traits)) return 'open_glide';
  if (traits.nasal) return 'nasal';
  if (traits.fricative && normalizedPhone(ipa).includes('\u031e')) return 'sonorant';
  if (traits.fricative || traits.affricate) return 'fricative';
  return 'sonorant';
}

function isTapCoda(ipa: string, traits: ReturnType<typeof phoneTraits>): boolean {
  const first = traits.base[0] ?? '';
  return /^[ɾɽⱱ]/u.test(first) || (/^[rʀʙ]/u.test(first) && normalizedPhone(ipa).includes('\u0306'));
}

/**
 * Natural singing duration target (ms) for non-entering codas given the in-beat rime span.
 * Keeps the main vowel nucleus clearly dominant (~62-70%+ of the rime) while giving open/glide,
 * nasal, and other non-entering codas generous, singable closure across short, medium, and long notes.
 */
function singingCodaTargetMs(codaClass: ArrangerCodaClass, rimeSpanMs: number): number {
  const rime = Math.max(40, rimeSpanMs);
  if (codaClass === 'open_glide') {
    const shortBlend = Math.max(0, Math.min(1, (rime - 200) / 400));
    const ratio = 0.35 + 0.03 * shortBlend;
    const raw = rime <= 1200
      ? rime * ratio
      : 1200 * 0.38 + (rime - 1200) * 0.20;
    return Math.round(Math.min(720, raw));
  }
  if (codaClass === 'nasal' || codaClass === 'sonorant') {
    const shortBlend = Math.max(0, Math.min(1, (rime - 200) / 400));
    const ratio = 0.26 + 0.06 * shortBlend;
    const raw = rime <= 1200
      ? rime * ratio
      : 1200 * 0.32 + (rime - 1200) * 0.18;
    return Math.round(Math.min(620, raw));
  }
  if (codaClass === 'fricative') {
    const raw = rime <= 800
      ? rime * 0.22
      : 800 * 0.22 + (rime - 800) * 0.10;
    return Math.round(Math.min(260, raw));
  }
  return 38;
}

/**
 * In singing, slower tempos elongate the sustained vowel nucleus rather than stretching
 * consonants linearly; keep consonant tempo adaptation gentle around natural articulation speed.
 */
function consonantTempoScale(refBpm: number, activeBpm: number): number {
  const ratio = refBpm / activeBpm;
  return Math.max(0.8, Math.min(1.12, Math.pow(ratio, 0.25)));
}

function isOnsetGlideOrHighMedial(_ipa: string, role: SegmentAnchor['role'], traits: ReturnType<typeof phoneTraits>): boolean {
  return isGlidePhone(_ipa, traits) || (role === 'onset' && traits.vowel && /^[iuyɪʏʊ]/u.test(traits.base));
}

/**
 * Convert isolated VCV citation priors (`speechPhoneDurations`) into crisp singing articulation
 * baselines so fricative/nasal onsets do not bloat in ballads while non-entering codas stay natural.
 */
function singingFallbackScale(ipa: string, role: SegmentAnchor['role']): number {
  const traits = phoneTraits(ipa);
  if (role === 'nucleus') return 0.78;
  if (role === 'onset') {
    if (isOnsetGlideOrHighMedial(ipa, role, traits)) return 0.62;
    if (traits.affricate) return traits.aspirated ? 0.68 : 1.0;
    if (traits.stop) {
      if (traits.aspirated) return 0.78;
      if (traits.voiced) return 0.90;
      return traits.base === 'ʔ' ? 1.05 : 1.28;
    }
    if (traits.fricative) {
      const isSibilant = /^[szʃʒʂʐɕʑ]/u.test(traits.base[0] ?? '');
      return traits.voiced ? 0.56 : (isSibilant ? 0.58 : 0.54);
    }
    if (traits.nasal) return 0.42;
    return 0.52;
  }
  if (role === 'coda') {
    const codaClass = classifyArrangerCoda(ipa);
    if (codaClass === 'stop') return 0.82;
    if (codaClass === 'fricative') return 0.65;
    if (codaClass === 'nasal') return 0.78;
    if (codaClass === 'open_glide') return isGlidePhone(ipa, traits) ? 1.15 : 0.78;
    return 0.82;
  }
  return 0.72;
}

function singingPhoneBounds(ipa: string, role: SegmentAnchor['role']): [number, number] {
  const traits = phoneTraits(ipa);
  if (role === 'onset') {
    if (isOnsetGlideOrHighMedial(ipa, role, traits)) {
      // High-vowel medials (`i/y/u` in `jia/qia/xia/hua`) need >= 44 ms so the main vowel never swallows palatalization.
      return traits.vowel ? [44, 74] : [30, 68];
    }
    if (traits.affricate) return traits.aspirated ? [84, 128] : [60, 92];
    if (traits.stop) {
      if (traits.aspirated) return [64, 98];
      if (traits.voiced) return [36, 64];
      return traits.base === 'ʔ' ? [22, 44] : [43, 60];
    }
    if (traits.fricative) {
      const isAlveoloPalatalFric = traits.base === 'ɕ';
      const isSibilant = /^[szʃʒʂʐɕʑ]/u.test(traits.base[0] ?? '');
      // `ɕ` (`xi/xu/xia`) needs >= 100 ms (5 frames @ 50 Hz) to sustain sibilant groove; <= 85 ms sounds affricated like `tɕ`.
      return traits.voiced ? [42, 92] : (isAlveoloPalatalFric ? [96, 118] : isSibilant ? [62, 108] : [48, 108]);
    }
    if (traits.nasal) return [38, 82];
    if (/^[ɾɽⱱ]/u.test(traits.base[0] ?? '')) return [22, 48];
    return [38, 85];
  }
  if (role === 'coda') {
    const codaClass = classifyArrangerCoda(ipa);
    if (codaClass === 'stop') return [24, 65];
    if (isTapCoda(ipa, traits)) return [22, 55];
    if (codaClass === 'fricative') return [48, 260];
    if (codaClass === 'open_glide') return [34, 720];
    return [34, 620];
  }
  return [55, 180];
}

function compressSegmentsToBudget(
  segments: ResolvedArrangerTiming['segments'],
  indices: readonly number[],
  budgetMs: number,
  poses: readonly SegmentAnchor[],
  segFloorMs?: readonly number[],
): void {
  if (!indices.length) return;
  const total = indices.reduce((sum, idx) => sum + segments[idx].preferred_ms, 0);
  if (total <= budgetMs) return;

  const floors = indices.map((idx) => {
    const seg = segments[idx];
    if (seg.stop_timing) {
      const rigidStop = Math.max(11, 10 + 1 + (seg.stop_timing.aspiration_ms > 0 ? 5 : 0));
      return seg.min_ms !== undefined ? Math.max(rigidStop, seg.min_ms) : rigidStop;
    }
    return seg.min_ms ?? 20;
  });
  const floorSum = floors.reduce((a, b) => a + b, 0);
  const target = Math.max(floorSum, Math.round(budgetMs));
  const slackSum = Math.max(1, total - floorSum);
  const ratio = Math.max(0, Math.min(1, (target - floorSum) / slackSum));

  indices.forEach((idx, k) => {
    const seg = segments[idx];
    const nextPref = Math.max(floors[k], Math.round(floors[k] + (seg.preferred_ms - floors[k]) * ratio));
    seg.preferred_ms = nextPref;
    const traits = phoneTraits(seg.ipa);
    if (traits.stop || poses[idx]?.stop_timing) {
      const isUnreleasedCoda =
        traits.unreleased || (seg.role === 'coda' && traits.base === 'ʔ');
      seg.stop_timing = speechStopTiming(seg.ipa, nextPref, isUnreleasedCoda ? { unreleased: true } : undefined);
      if (seg.min_ms !== undefined) {
        const rigidStop = Math.max(11, 10 + 1 + (seg.stop_timing.aspiration_ms > 0 ? 5 : 0));
        const explicitFloor = segFloorMs?.[idx] ?? 0;
        const scaledStopMin = Math.max(rigidStop, explicitFloor, Math.round(nextPref * 0.65));
        seg.min_ms = Math.min(seg.min_ms, scaledStopMin, nextPref);
      }
    } else if (seg.min_ms !== undefined) {
      const explicitFloor = segFloorMs?.[idx] ?? 0;
      const proportionalMin = Math.max(18, Math.round(nextPref * 0.48));
      seg.min_ms = Math.min(seg.min_ms, Math.max(explicitFloor, proportionalMin), nextPref);
    }
  });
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
  preBeatCount?: number;
  leadMs: number;
  /** Duration (ms) of the immediately preceding contiguous syllable, used to avoid over-stealing rapid short notes. */
  prevSpanMs?: number;
  /** Pre-beat lead (ms) claimed from the tail of this syllable by the immediately following syllable, if contiguous. */
  nextPreBeatLeadMs?: number;
  userRatios?: readonly number[];
  userDurationsMs?: readonly number[];
  predictedPhoneMs?: PredictedPhoneDurations;
  rowIpa: string;
  consonantFloor?: ConsonantFloorConfig;
  consonantLeadPolicy?: ConsonantLeadPolicy;
}): ResolvedArrangerTiming {
  const {
    poses, spanMs, bpm, breath, anticipates, leadMs,
    userRatios, userDurationsMs, predictedPhoneMs, rowIpa, consonantFloor, consonantLeadPolicy,
  } = params;
  const nucIdx = Math.max(0, poses.findIndex((p) => p.role === 'nucleus'));
  const effectivePreBeatCount = breath
    ? 0
    : typeof params.preBeatCount === 'number'
      ? Math.max(0, Math.min(nucIdx, Math.floor(params.preBeatCount)))
      : countPreBeatOnsetSegments(poses, anticipates, breath, consonantLeadPolicy);
  const safeSpanMs = Math.max(60, Number.isFinite(spanMs) ? spanMs : 400);
  const floorActive = !breath && isConsonantFloorActive(consonantFloor);
  const nonRestPoseCount = poses.reduce((acc, phone) => acc + (phone.role === 'rest' ? 0 : 1), 0);
  const rawSegFloorsMs = poses.map((phone) =>
    floorActive && isAspiratedOrFricativeSegment(phone)
      ? computeConsonantFloorTargetMs(consonantFloor, safeSpanMs, nonRestPoseCount)
      : 0,
  );
  // Keep in-beat consonant floor totals feasible so ultra-short notes keep room for the vowel nucleus.
  const segFloorMs = [...rawSegFloorsMs];
  if (floorActive) {
    const inBeatIndices = poses
      .map((p, idx) => ({ p, idx }))
      .filter(({ p, idx }) => segFloorMs[idx] > 0 && (p.role === 'coda' || (idx >= effectivePreBeatCount && idx < nucIdx)))
      .map(({ idx }) => idx);
    const inBeatSum = inBeatIndices.reduce((acc, idx) => acc + segFloorMs[idx], 0);
    const maxInBeatRoom = Math.max(20, safeSpanMs - 30);
    if (inBeatSum > maxInBeatRoom && inBeatSum > 0) {
      const scale = maxInBeatRoom / inBeatSum;
      for (const idx of inBeatIndices) {
        segFloorMs[idx] = Math.max(16, Math.floor(segFloorMs[idx] * scale));
      }
    }
  }

  const hasExplicitDurations = Boolean(
    userDurationsMs
    && userDurationsMs.length === poses.length
    && userDurationsMs.every((ms) => Number.isFinite(ms) && ms > 0),
  );
  const hasRatios = Boolean(userRatios && userRatios.length === poses.length);
  if (hasExplicitDurations || hasRatios) {
    let preBeatPrefSum = 0;
    let preBeatFloorSum = 0;
    const customSegments = poses.map((phone, pIdx) => {
      const floor = segFloorMs[pIdx];
      const traits = phoneTraits(phone.ipa);
      const isStop = !breath && (traits.stop || Boolean(phone.stop_timing));
      const rigidStopMin = isStop ? (traits.aspirated ? 16 : 11) : 12;
      const baseTarget = hasExplicitDurations
        ? Math.round(userDurationsMs![pIdx])
        : Math.round(spanMs * userRatios![pIdx]);
      const pref = Math.max(rigidStopMin, floor, baseTarget);
      if (pIdx < effectivePreBeatCount) {
        preBeatPrefSum += pref;
        if (floor > 0) preBeatFloorSum += floor;
      }
      const isUnreleasedCoda = traits.unreleased || (phone.role === 'coda' && traits.base === 'ʔ');
      const stopTiming = isStop ? speechStopTiming(phone.ipa, pref, isUnreleasedCoda ? { unreleased: true } : undefined) : undefined;
      const minMs = stopTiming
        ? (floor > 0 ? Math.max(rigidStopMin, floor) : undefined)
        : (floor > 0 ? floor : Math.max(12, Math.min(20, pref)));
      return {
        id: phone.id,
        ipa: phone.ipa,
        role: phone.role,
        voiced: breath ? false : phone.voiced,
        preferred_ms: pref,
        min_ms: minMs,
        preserve_preferred_ms: true,
        stop_timing: stopTiming,
      };
    });
    const effectiveLeadMs = effectivePreBeatCount <= 0
      ? null
      : preBeatPrefSum > 0
        ? Math.max(12, preBeatFloorSum, Math.round(preBeatPrefSum))
        : Math.max(leadMs, preBeatFloorSum);
    return {
      segments: customSegments,
      lead_ms: effectiveLeadMs,
      pre_beat_count: effectivePreBeatCount,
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
    const tempoRatio = consonantTempoScale(predBpm, safeBpm);
    naturalMs = predictedPhoneMs!.durationsMs.map((ms) => Math.max(15, Math.round(ms * tempoRatio)));
  } else {
    const phones = poses.map((p) => p.ipa);
    const tempoRatio = consonantTempoScale(REFERENCE_SPEECH_BPM, safeBpm);
    naturalMs = speechPhoneDurations(phones).map((ms, idx) => {
      const role = poses[idx]?.role ?? 'nucleus';
      const scale = singingFallbackScale(phones[idx], role);
      return Math.max(15, Math.round(ms * scale * tempoRatio));
    });
  }

  const preBeatOnsetIndices: number[] = [];
  const inBeatOnsetIndices: number[] = [];
  const codaIndices: number[] = [];
  const nucLengthScale = phoneTraits(poses[nucIdx]?.ipa ?? '').lengthScale;
  const longNucleusCodaAttenuation = nucLengthScale > 1.2 ? 0.85 : 1.0;
  const nextLeadReserveMs = !breath && typeof params.nextPreBeatLeadMs === 'number' && Number.isFinite(params.nextPreBeatLeadMs) && params.nextPreBeatLeadMs > 0
    ? Math.min(params.nextPreBeatLeadMs, Math.max(0, safeSpanMs - Math.max(60, Math.round(safeSpanMs * 0.42))))
    : 0;
  const codaAvailSpanMs = Math.max(60, safeSpanMs - nextLeadReserveMs);
  let inBeatOnsetPrefSum = 0;
  const segments = poses.map((phone, pIdx) => {
    const nat = naturalMs[pIdx] ?? 80;
    const traits = phoneTraits(phone.ipa);
    const floor = segFloorMs[pIdx];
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

    const [lo, hi] = singingPhoneBounds(phone.ipa, phone.role);

    if (phone.role === 'onset' || phone.role === 'aspiration') {
      const pref = Math.max(lo, floor, Math.min(Math.max(hi, floor), nat));
      if (pIdx < effectivePreBeatCount) {
        preBeatOnsetIndices.push(pIdx);
      } else {
        inBeatOnsetIndices.push(pIdx);
        inBeatOnsetPrefSum += pref;
      }
      const stopTiming = traits.stop || phone.stop_timing
        ? speechStopTiming(phone.ipa, pref)
        : undefined;
      const rigidStopMin = stopTiming
        ? 10 + 1 + (stopTiming.aspiration_ms > 0 ? 5 : 0)
        : 18;
      const stopSoftMin = stopTiming
        ? (traits.base === 'ʔ'
          ? 16
          : traits.affricate
            ? (traits.aspirated ? 82 : 60)
            : (traits.aspirated ? 64 : 43))
        : 18;
      const baseMin = stopTiming
        ? Math.min(pref, Math.max(rigidStopMin, stopSoftMin, Math.round(pref * 0.48)))
        : Math.max(18, Math.min(pref, Math.round(pref * 0.48)));
      const effMin = floor > 0 ? Math.max(baseMin, floor) : baseMin;
      return {
        id: phone.id,
        ipa: phone.ipa,
        role: phone.role,
        voiced: phone.voiced,
        preferred_ms: pref,
        min_ms: effMin,
        stop_timing: stopTiming,
      };
    }

    if (phone.role === 'coda') {
      codaIndices.push(pIdx);
      const codaClass = classifyArrangerCoda(phone.ipa);
      const isShortStopOrTap = codaClass === 'stop' || isTapCoda(phone.ipa, traits);
      let target: number;
      if (isShortStopOrTap) {
        // Entering-tone stop codas (-p̚/-t̚/-k̚/-q̚/-ʔ) and ballistic taps stay crisp and short.
        target = Math.max(lo, floor, Math.min(Math.max(hi, floor), nat));
      } else {
        const estInBeatOnset = Math.min(inBeatOnsetPrefSum, Math.round(codaAvailSpanMs * 0.35));
        const rimeSpanMs = Math.max(40, codaAvailSpanMs - estInBeatOnset);
        const scaledSingingTarget = Math.round(
          singingCodaTargetMs(codaClass, rimeSpanMs) * traits.lengthScale * longNucleusCodaAttenuation,
        );
        const boundedSinging = Math.max(lo, Math.min(hi, scaledSingingTarget));
        if (!hasPredicted) {
          target = Math.max(floor, boundedSinging);
        } else {
          // Respect speech-rate Text2Prosody durations on normal notes, but relax sustained notes smoothly.
          const boundedNat = Math.max(lo, Math.min(hi, nat));
          const sustainBlend = codaAvailSpanMs <= 680 ? 0 : Math.min(1, (codaAvailSpanMs - 680) / 420);
          const relaxed = Math.round(boundedNat + Math.max(0, boundedSinging - boundedNat) * sustainBlend);
          target = Math.max(floor, relaxed);
        }
      }
      const isUnreleasedCoda = traits.unreleased || traits.base === 'ʔ';
      const stopTiming = traits.stop || phone.stop_timing
        ? speechStopTiming(phone.ipa, target, isUnreleasedCoda ? { unreleased: true } : undefined)
        : undefined;
      const baseMin = stopTiming
        ? 10 + 1 + (stopTiming.aspiration_ms > 0 ? 5 : 0)
        : Math.max(18, Math.min(target, Math.round(target * 0.46)));
      const effMin = floor > 0 ? Math.max(baseMin, floor) : baseMin;
      return {
        id: phone.id,
        ipa: phone.ipa,
        role: phone.role,
        voiced: phone.voiced,
        preferred_ms: target,
        min_ms: stopTiming ? (floor > 0 ? effMin : undefined) : effMin,
        ...(isShortStopOrTap ? {} : { preserve_preferred_ms: true }),
        stop_timing: stopTiming,
      };
    }

    // Nucleus absorbs musical sustain; keep its natural preference bounded sensibly.
    const pref = Math.max(lo, floor, Math.min(Math.max(hi, floor), nat));
    return {
      id: phone.id,
      ipa: phone.ipa,
      role: phone.role,
      voiced: phone.voiced,
      preferred_ms: pref,
      min_ms: Math.max(35, floor, Math.min(pref, Math.round(pref * 0.55))),
      stop_timing: undefined,
    };
  });

  const preBeatFloorSum = preBeatOnsetIndices.reduce((sum, idx) => sum + segFloorMs[idx], 0);
  const inBeatOnsetFloorSum = inBeatOnsetIndices.reduce((sum, idx) => sum + segFloorMs[idx], 0);
  const codaFloorSum = codaIndices.reduce((sum, idx) => sum + segFloorMs[idx], 0);

  if (!breath) {
    // Prevent coda segments from crowding out short notes' vowel nucleus while giving
    // open/glide, nasal, and other non-entering codas generous room relative to entering-tone stops.
    if (codaIndices.length > 0) {
      const nonFloorCodaReserve = codaIndices.filter((idx) => segFloorMs[idx] === 0).length * 20;
      const minCodaFloorBudget = codaFloorSum > 0 ? Math.min(Math.max(30, safeSpanMs - 30), codaFloorSum + nonFloorCodaReserve) : 0;
      const codaClasses = codaIndices.map((idx) => classifyArrangerCoda(segments[idx].ipa));
      const allStopCodas = codaClasses.every((cls) => cls === 'stop');
      const hasOpenGlideCoda = codaClasses.includes('open_glide');
      const codaShare = allStopCodas
        ? (inBeatOnsetIndices.length === 0 ? 0.28 : 0.24)
        : hasOpenGlideCoda
          ? (inBeatOnsetIndices.length === 0 ? 0.40 : 0.36)
          : (inBeatOnsetIndices.length === 0 ? 0.36 : 0.32);
      const maxCodaBudget = Math.max(Math.round(codaAvailSpanMs * codaShare), minCodaFloorBudget);
      compressSegmentsToBudget(segments, codaIndices, maxCodaBudget, poses, segFloorMs);
    }

    // Bound multi-segment voiceless pre-beat clusters (e.g. `s + t`, `s + p`, `k + l̥`) so pre-beat
    // lead stays crisp and does not carve away the preceding syllable's sustained vowel.
    if (preBeatOnsetIndices.length > 1) {
      const hasAspiratedPreBeat = preBeatOnsetIndices.some((idx) => phoneTraits(segments[idx].ipa).aspirated);
      const nonFloorPreReserve = preBeatOnsetIndices.filter((idx) => segFloorMs[idx] === 0).length * 20;
      const compoundCap = Math.max(leadMs, hasAspiratedPreBeat ? 160 : 125, preBeatFloorSum + nonFloorPreReserve);
      compressSegmentsToBudget(segments, preBeatOnsetIndices, compoundCap, poses, segFloorMs);
    }

    // When immediately following a rapid short syllable (e.g. 16th-note narrative runs < 300 ms),
    // gently rein in pre-beat voiceless anticipation so it does not swallow the preceding syllable's
    // voiced onset and vowel nucleus.
    if (
      preBeatOnsetIndices.length > 0
      && typeof params.prevSpanMs === 'number'
      && Number.isFinite(params.prevSpanMs)
      && params.prevSpanMs < 300
    ) {
      const hasAspiratedAffricatePre = preBeatOnsetIndices.some((idx) => {
        const t = phoneTraits(segments[idx].ipa);
        return t.aspirated && t.affricate;
      });
      const hasAspiratedOrAffricatePre = preBeatOnsetIndices.some((idx) => {
        const t = phoneTraits(segments[idx].ipa);
        return t.aspirated || t.affricate;
      });
      const hasAlveoloPalatalFricPre = preBeatOnsetIndices.some((idx) => phoneTraits(segments[idx].ipa).base === 'ɕ');
      const shortPreFloor =
        hasAlveoloPalatalFricPre && params.prevSpanMs >= 240
          ? 84
          : hasAspiratedAffricatePre && params.prevSpanMs >= 220
            ? 82
            : hasAspiratedAffricatePre
              ? 76
              : hasAspiratedOrAffricatePre
                ? 64
                : 50;
      const nonFloorPreReserve = preBeatOnsetIndices.filter((idx) => segFloorMs[idx] === 0).length * 20;
      const prevBudgetCap = Math.max(
        shortPreFloor,
        Math.round(params.prevSpanMs * 0.36),
        preBeatFloorSum + nonFloorPreReserve,
      );
      compressSegmentsToBudget(segments, preBeatOnsetIndices, prevBudgetCap, poses, segFloorMs);
    }

    // When any onset segments start on the beat (voiced medials/glides or voiced consonants),
    // in-beat onset + coda share `spanMs` with the nucleus: protect voiced/compound onsets on short
    // closed syllables while still preserving room for the vowel nucleus and non-entering codas.
    if (inBeatOnsetIndices.length > 0) {
      if (codaIndices.length > 0) {
        const nonFloorOnsetReserve = inBeatOnsetIndices.filter((idx) => segFloorMs[idx] === 0).length * 20;
        const minOnsetFloorBudget = inBeatOnsetFloorSum > 0
          ? Math.min(Math.max(30, safeSpanMs - 30), inBeatOnsetFloorSum + nonFloorOnsetReserve)
          : 0;
        const hasStopInBeatOnset = inBeatOnsetIndices.some((idx) => Boolean(segments[idx].stop_timing));
        const onsetShare = inBeatOnsetIndices.length > 1 ? 0.38 : (hasStopInBeatOnset ? 0.34 : 0.31);
        const maxInBeatOnsetBudget = Math.max(Math.round(safeSpanMs * onsetShare), minOnsetFloorBudget);
        compressSegmentsToBudget(segments, inBeatOnsetIndices, maxInBeatOnsetBudget, poses, segFloorMs);
      }
      const edgeIndices = [...inBeatOnsetIndices, ...codaIndices];
      const edgeFloorSum = inBeatOnsetFloorSum + codaFloorSum;
      const nonFloorEdgeReserve = edgeIndices.filter((idx) => segFloorMs[idx] === 0).length * 18;
      const minEdgeFloorBudget = edgeFloorSum > 0 ? Math.min(Math.max(30, safeSpanMs - 25), edgeFloorSum + nonFloorEdgeReserve) : 0;
      const edgeShare = inBeatOnsetIndices.length > 1 && codaIndices.length > 0 ? 0.58 : 0.54;
      const maxEdgeBudget = Math.max(30, Math.round(safeSpanMs * edgeShare), minEdgeFloorBudget);
      compressSegmentsToBudget(segments, edgeIndices, maxEdgeBudget, poses, segFloorMs);
    }
  }

  const preBeatNaturalSum = preBeatOnsetIndices.reduce((sum, idx) => sum + segments[idx].preferred_ms, 0);
  const leadCap = Math.max(leadMs, 145, preBeatFloorSum);

  // When natural prosody durations exist, let single-onset anticipation match the predicted voiceless
  // onset length (bounded reasonably so long aspirated affricates get space while short stops stay crisp).
  const effectiveLeadMs = effectivePreBeatCount <= 0
    ? null
    : preBeatNaturalSum > 0
      ? Math.max(20, preBeatFloorSum, Math.min(leadCap, Math.round(preBeatNaturalSum)))
      : Math.max(leadMs, preBeatFloorSum);

  return { segments, lead_ms: effectiveLeadMs, pre_beat_count: effectivePreBeatCount };
}
