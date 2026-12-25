import {
  SAMPLE_RATE_HZ,
  type Clip,
  type F0PinSegment,
  type F0ResidualSegment,
  type GlottisMixSpan,
  type PhonationAnchor,
  type PoseOverride,
  type PressurePoint,
  type QtaTargetCandidate,
  type QtaTargetSpan,
  type SegmentAnchor,
  type Syllable,
  type VcProject,
} from '@vocalcut/core';
import { findSyllableNucleusIndex } from './research-utils';
import { isSyllableFinalGlottalStop, phoneTraits } from '@/data/ipa-segments';

export type ReverseClipPhonemesPlan =
  | {
      ok: true;
      nextProject: VcProject;
      nextClip: Clip;
      reversedPhonemeCount: number;
      reversedSyllableCount: number;
      contiguous: boolean;
    }
  | {
      ok: false;
      reason: 'no_clip' | 'too_few_phonemes';
    };

function mirrorQtaCandidate(
  cand: QtaTargetCandidate | undefined,
  durSec: number,
): QtaTargetCandidate | undefined {
  if (!cand) return undefined;
  return {
    ...cand,
    m_st_per_s: Number((-cand.m_st_per_s).toFixed(4)),
    b_end_st: Number((cand.b_end_st - cand.m_st_per_s * durSec).toFixed(4)),
  };
}

function mirrorToneLevels(raw?: string): string | undefined {
  if (!raw) return raw;
  const trimmed = raw.trim();
  if (!trimmed) return raw;
  return Array.from(trimmed).reverse().join('');
}

function mirrorSyllableContents(
  origSyl: Syllable,
  newStart: number,
  newEnd: number,
): Syllable {
  const oldStart = origSyl.start_smp;
  const oldEnd = origSyl.end_smp;
  const origSegs = origSyl.segments;
  const nSegs = origSegs.length;

  // 1. Reverse segments and mirror every [start_smp, end_smp) with exact duration preservation.
  const nextSegs: SegmentAnchor[] = [];
  for (let i = nSegs - 1; i >= 0; i--) {
    const seg = origSegs[i];
    const segNewStart = newStart + (oldEnd - seg.end_smp);
    const segNewEnd = newStart + (oldEnd - seg.start_smp);
    nextSegs.push({
      ...seg,
      start_smp: segNewStart,
      end_smp: segNewEnd,
    });
  }

  // 2. Sync roles, elastic flags, and nucleus_index on the reversed speech phonemes.
  const speechIndices: number[] = [];
  const speechPhones: string[] = [];
  for (let i = 0; i < nextSegs.length; i++) {
    const seg = nextSegs[i];
    if (seg.role === 'rest' || seg.ipa === 'sil') {
      seg.role = 'rest';
      seg.voiced = false;
      seg.elastic = false;
    } else {
      speechIndices.push(i);
      speechPhones.push(seg.ipa);
    }
  }
  let nucleusIndex = 0;
  if (speechPhones.length > 0) {
    const localNuc = Math.max(0, Math.min(speechPhones.length - 1, findSyllableNucleusIndex(speechPhones)));
    nucleusIndex = speechIndices[localNuc];
    for (let k = 0; k < speechIndices.length; k++) {
      const seg = nextSegs[speechIndices[k]];
      const role: SegmentAnchor['role'] = k < localNuc ? 'onset' : k === localNuc ? 'nucleus' : 'coda';
      const tr = phoneTraits(seg.ipa);
      seg.role = role;
      seg.elastic = !tr.stop && (role === 'nucleus' || (role === 'coda' && (tr.vowel || tr.nasal || tr.sonorant)));
    }
  }

  // 3. Mirror qTA pitch target spans and invert slope m -> -m, b_end -> b_end - m*D.
  const nextTargets: QtaTargetSpan[] = (origSyl.targets ?? [])
    .map((span) => {
      const durSec = Math.max(0, span.end_smp - span.start_smp) / SAMPLE_RATE_HZ;
      const tStart = Math.max(newStart, newStart + (oldEnd - span.end_smp));
      const tEnd = Math.min(newEnd, newStart + (oldEnd - span.start_smp));
      return {
        ...span,
        start_smp: tStart,
        end_smp: tEnd,
        candidates: {
          ...span.candidates,
          default: mirrorQtaCandidate(span.candidates.default, durSec),
          user: mirrorQtaCandidate(span.candidates.user, durSec),
          transfer: mirrorQtaCandidate(span.candidates.transfer, durSec),
          score: mirrorQtaCandidate(span.candidates.score, durSec),
        },
      };
    })
    .filter((span) => span.end_smp > span.start_smp)
    .sort((a, b) => a.start_smp - b.start_smp);

  // 4. Remap syllable overrides (poses, f0_resid, pressure, glottis).
  const oldSegIds = origSegs.map((s) => s.id);
  const nextPoses: PoseOverride[] = (origSyl.overrides?.poses ?? [])
    .map((pose): PoseOverride | null => {
      let oldIdx = pose.seg_index;
      if (pose.seg_id) {
        const byId = oldSegIds.indexOf(pose.seg_id);
        if (byId >= 0) oldIdx = byId;
      }
      if (oldIdx < 0 || oldIdx >= nSegs) return null;
      const newIdx = nSegs - 1 - oldIdx;
      return {
        ...pose,
        seg_index: newIdx,
        seg_id: nextSegs[newIdx]?.id ?? pose.seg_id,
      };
    })
    .filter((p): p is PoseOverride => p !== null);

  const nextF0Resid: F0ResidualSegment[] = (origSyl.overrides?.f0_resid ?? []).map((seg) => ({
    ...seg,
    points: [...seg.points]
      .map((pt) => ({ ...pt, u: Math.max(0, Math.min(1, 1 - pt.u)) }))
      .sort((a, b) => a.u - b.u),
  }));

  const nextPressure: PressurePoint[] = [...(origSyl.overrides?.pressure ?? [])]
    .map((pt) => ({ ...pt, u: Math.max(0, Math.min(1, 1 - pt.u)) }))
    .sort((a, b) => a.u - b.u);

  const nextGlottis: GlottisMixSpan[] = [...(origSyl.overrides?.glottis ?? [])]
    .map((span) => ({
      ...span,
      u0: Math.max(0, Math.min(1, 1 - span.u1)),
      u1: Math.max(0, Math.min(1, 1 - span.u0)),
    }))
    .sort((a, b) => a.u0 - b.u0);

  // 5. Update checked / glottal coda metadata based on the new last speech phone.
  const lastSpeech = speechPhones.at(-1);
  const lastTraits = lastSpeech ? phoneTraits(lastSpeech) : null;
  const isGlottalCoda = isSyllableFinalGlottalStop(speechPhones);
  const isChecked = Boolean(lastTraits && lastTraits.stop && lastTraits.unreleased);

  return {
    ...origSyl,
    start_smp: newStart,
    end_smp: newEnd,
    ipa: speechPhones.length > 0 ? speechPhones : origSyl.ipa.slice().reverse(),
    nucleus_index: nucleusIndex,
    tone_levels: mirrorToneLevels(origSyl.tone_levels),
    checked: isChecked,
    coda_release: isGlottalCoda ? 'glottal' : isChecked ? 'unreleased' : undefined,
    segments: nextSegs,
    targets: nextTargets,
    overrides: {
      ...origSyl.overrides,
      poses: nextPoses,
      f0_resid: nextF0Resid,
      pressure: nextPressure,
      glottis: nextGlottis,
    },
  };
}

/**
 * Pure planner that reverses the phoneme sequence of a clip (whole track or selected syllables)
 * via exact lossless time-mirroring:
 * - Preserves every segment's exact duration (so 11 ms rigid stop floors are never violated)
 * - Mirrors silence gaps, qTA F0 targets, syllable overrides, F0 pins, and phonation anchors
 *   so re-synthesizing and playing the result backwards reconstructs speech in reverse.
 */
export function planReverseProjectPhonemes(
  project: VcProject,
  clipId: string,
  targetSyllableIds?: ReadonlySet<string>,
): ReverseClipPhonemesPlan {
  const origClip = project.clips[clipId];
  if (!origClip || origClip.syllable_order.length === 0) {
    return { ok: false, reason: 'no_clip' };
  }

  const targetIndices: number[] = [];
  for (let i = 0; i < origClip.syllable_order.length; i++) {
    const sid = origClip.syllable_order[i];
    if (!origClip.syllables[sid]) continue;
    if (!targetSyllableIds || targetSyllableIds.has(sid)) {
      targetIndices.push(i);
    }
  }
  if (targetIndices.length === 0) {
    return { ok: false, reason: 'too_few_phonemes' };
  }

  let totalSpeechPhones = 0;
  let maxPhonesInAnySyl = 0;
  for (const idx of targetIndices) {
    const syl = origClip.syllables[origClip.syllable_order[idx]];
    const count = syl.segments.filter((seg) => seg.role !== 'rest' && seg.ipa !== 'sil').length;
    totalSpeechPhones += count;
    if (count > maxPhonesInAnySyl) maxPhonesInAnySyl = count;
  }

  const contiguous = targetIndices.every((idx, k) => k === 0 || idx === targetIndices[k - 1] + 1);
  const canReverse = contiguous
    ? (targetIndices.length > 1 ? totalSpeechPhones >= 2 : maxPhonesInAnySyl >= 2)
    : maxPhonesInAnySyl >= 2;
  if (!canReverse) {
    return { ok: false, reason: 'too_few_phonemes' };
  }

  const nextProject = JSON.parse(JSON.stringify(project)) as VcProject;
  const nextClip = nextProject.clips[clipId];

  if (contiguous) {
    const firstIdx = targetIndices[0];
    const lastIdx = targetIndices[targetIndices.length - 1];
    const isWholeClip = firstIdx === 0 && lastIdx === origClip.syllable_order.length - 1;
    const firstSyl = origClip.syllables[origClip.syllable_order[firstIdx]];
    const lastSyl = origClip.syllables[origClip.syllable_order[lastIdx]];
    const spanStart = isWholeClip ? Math.min(origClip.start_smp, firstSyl.start_smp) : firstSyl.start_smp;
    const spanEnd = isWholeClip ? Math.max(origClip.end_smp, lastSyl.end_smp) : lastSyl.end_smp;

    const reversedIds = targetIndices.map((idx) => origClip.syllable_order[idx]).reverse();
    for (let k = 0; k < reversedIds.length; k++) {
      const sid = reversedIds[k];
      const origSyl = origClip.syllables[sid];
      const newStart = spanStart + (spanEnd - origSyl.end_smp);
      const newEnd = spanStart + (spanEnd - origSyl.start_smp);
      nextClip.syllable_order[firstIdx + k] = sid;
      nextClip.syllables[sid] = mirrorSyllableContents(origSyl, newStart, newEnd);
    }

    // Mirror project-level F0 pins inside [spanStart, spanEnd]
    if (nextProject.f0_pins?.length && spanEnd > spanStart) {
      const nextPins: F0PinSegment[] = [];
      for (const pin of nextProject.f0_pins) {
        const mappedPts = pin.points
          .map((pt) =>
            pt.t_smp >= spanStart && pt.t_smp <= spanEnd
              ? { ...pt, t_smp: spanStart + (spanEnd - pt.t_smp) }
              : { ...pt },
          )
          .sort((a, b) => a.t_smp - b.t_smp);
        const dedupPts: typeof mappedPts = [];
        for (const pt of mappedPts) {
          const prev = dedupPts[dedupPts.length - 1];
          if (prev && prev.t_smp === pt.t_smp) {
            dedupPts[dedupPts.length - 1] = pt;
          } else {
            dedupPts.push(pt);
          }
        }
        if (dedupPts.length >= 2 && dedupPts[dedupPts.length - 1].t_smp > dedupPts[0].t_smp) {
          nextPins.push({
            ...pin,
            start_smp: dedupPts[0].t_smp,
            end_smp: dedupPts[dedupPts.length - 1].t_smp,
            points: dedupPts,
          });
        }
      }
      nextProject.f0_pins = nextPins;
    }

    // Mirror project-level phonation anchors inside [spanStart, spanEnd]
    if (nextProject.phonation_anchor_order?.length && spanEnd > spanStart) {
      const anchors = nextProject.phonation_anchor_order
        .map((aid) => nextProject.phonation_anchors[aid])
        .filter((a): a is PhonationAnchor => Boolean(a))
        .map((anc) =>
          anc.t_smp >= spanStart && anc.t_smp <= spanEnd
            ? { ...anc, t_smp: spanStart + (spanEnd - anc.t_smp) }
            : { ...anc },
        )
        .sort((a, b) => a.t_smp - b.t_smp);
      nextProject.phonation_anchor_order = anchors.map((a) => a.id);
      nextProject.phonation_anchors = Object.fromEntries(anchors.map((a) => [a.id, a]));
    }
  } else {
    // Non-contiguous subset: reverse internal phonemes inside each selected syllable without disturbing gaps.
    for (const idx of targetIndices) {
      const sid = origClip.syllable_order[idx];
      const origSyl = origClip.syllables[sid];
      nextClip.syllables[sid] = mirrorSyllableContents(origSyl, origSyl.start_smp, origSyl.end_smp);
    }
  }

  return {
    ok: true,
    nextProject,
    nextClip,
    reversedPhonemeCount: totalSpeechPhones,
    reversedSyllableCount: targetIndices.length,
    contiguous,
  };
}

/** Pure sample-order reversal for a single audio channel. */
export function reverseChannelSamples(samples: Float32Array): Float32Array<ArrayBuffer> {
  const n = samples.length;
  const out = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    out[i] = samples[n - 1 - i];
  }
  return out;
}

/** Create a time-reversed AudioBuffer copy across all channels. */
export function reverseAudioBuffer(buffer: AudioBuffer): AudioBuffer {
  const reversed = new AudioBuffer({
    numberOfChannels: buffer.numberOfChannels,
    length: Math.max(1, buffer.length),
    sampleRate: buffer.sampleRate,
  });
  for (let ch = 0; ch < buffer.numberOfChannels; ch++) {
    const src = buffer.getChannelData(ch);
    const rev = reverseChannelSamples(src);
    reversed.copyToChannel(rev, ch);
  }
  return reversed;
}
