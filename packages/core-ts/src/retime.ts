/**
 * Anchor Retiming Pure Function (`retime()`)
 *
 * Implements piecewise-linear retiming across elastic & rigid segments:
 *  - Rigid segments (stop release, aspiration/VOT, transition ramps) preserve duration
 *  - Elastic segments (vowel steady-state, fricative steady, nasal, closure hold, rest) absorb stretch/compression
 *  - Blocks with `{ ok: false, error: { code: 'rigid_floor', ... } }` if target duration violates
 *    stop rigid floors (closure >= 10 ms, release >= 1 ms) or locked landmarks
 *  - Updates ART (segments/syllables), PHON (phonation anchors), F0 (qTA targets `m' = m * D / D'` & pins),
 *    and PS (pressure timeline) in lockstep
 */

import {
  SAMPLE_RATE_HZ,
  fail,
  msToSamples,
  ok,
  samplesToMs,
  type Clip,
  type F0PinSegment,
  type PhonationAnchor,
  type Result,
  type SegmentAnchor,
  type StopTiming,
  type Syllable,
} from './types';
import { STOP_RIGID_FLOOR } from './scheduler';

export interface RetimeMappingEntry {
  old_start_smp: number;
  old_end_smp: number;
  new_start_smp: number;
  new_end_smp: number;
  elastic_scale: number;
  rigid_scale: number;
}

export interface RetimeBoundaryRequest {
  clip_id: string;
  syllable_id: string;
  segment_id?: string;
  new_start_smp?: number;
  new_end_smp: number;
}

export interface RetimeResult {
  clip: Clip;
  phonation_anchors: Record<string, PhonationAnchor>;
  f0_pins: F0PinSegment[];
  mappings: RetimeMappingEntry[];
  warnings: string[];
}

const RHYME_SONORANT_BASES = new Set(
  Array.from('aeiouyɑɒɔəɛɤɪʊʌæɐøœɨʉɯɶɞɘɵɜɚɝɩʏɿʅʮʯᴀᴇmɱnɳɲŋɴlɭʎʟɹɻjɰwʋrʀʙ'),
);

const STOP_BASES = new Set(Array.from('pbtdʈɖȶȡcɟkɡgqɢʡʔɓɗᶑʄɠʛ'));
const FRIC_BASES = new Set(Array.from('ɸβfvθðszʃʒʂʐɕʑçʝxɣχʁħʕʜʢhɦɬɮꞎ𝼅'));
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

function isAffricateIpa(raw: string): boolean {
  const expanded = raw
    .replace(/[ʦʣʧʤʨʥꭧꭦ]/gu, (ch) => AFFRICATE_LIGATURE_MAP[ch] ?? ch)
    .normalize('NFD')
    .replace(/[\p{M}ʰʱʷꟹᵝʲˠˤ˞ʼⁿˡːˑ˘˔˕˖˗˓˒\u25ccˈˌ͜͢͡]/gu, '');
  const chars = Array.from(expanded);
  return chars.length >= 2 && STOP_BASES.has(chars[0]) && FRIC_BASES.has(chars[1]);
}

function isRhymeElasticSegment(seg: SegmentAnchor): boolean {
  if (seg.role === 'rest' || seg.role === 'onset' || seg.role === 'aspiration' || seg.stop_timing) {
    return false;
  }
  if (seg.role === 'nucleus') return true;
  if (seg.role === 'coda') {
    if (seg.elastic) return true;
    const base = seg.ipa
      .normalize('NFD')
      .replace(/[\p{M}ʰʱʷꟹᵝʲˠˤ˞ʼⁿˡːˑ˘˔˕˖˗˓˒\u25ccˈˌ͜͡]/gu, '');
    const first = Array.from(base)[0] ?? '';
    return RHYME_SONORANT_BASES.has(first);
  }
  return Boolean(seg.elastic);
}

function segmentMinFloorSmp(seg: SegmentAnchor): number {
  const durSmp = Math.max(0, seg.end_smp - seg.start_smp);
  if (seg.stop_timing) {
    const st = seg.stop_timing;
    if (st.locked) return durSmp;
    if (!st.auto_generated) {
      return msToSamples(STOP_RIGID_FLOOR.closure_ms + st.release_ms + st.aspiration_ms);
    }
    return msToSamples(STOP_RIGID_FLOOR.closure_ms + STOP_RIGID_FLOOR.release_ms);
  }
  if (seg.role === 'rest') return 0;
  if (seg.role === 'aspiration') return Math.min(durSmp, msToSamples(10));
  if (seg.role === 'nucleus' || seg.elastic) return Math.min(durSmp, msToSamples(20));
  return Math.min(durSmp, msToSamples(15));
}

function allocateIntegerBudget(
  weights: readonly number[],
  floors: readonly number[],
  budget: number,
): number[] {
  const n = weights.length;
  if (n === 0) return [];
  const out = floors.map((f) => Math.max(0, Math.round(f)));
  const floorSum = out.reduce((a, b) => a + b, 0);
  if (budget <= floorSum) return out;

  const fixed = new Array<boolean>(n).fill(false);
  const exact = new Array<number>(n).fill(0);
  let remBudget = budget;

  for (let pass = 0; pass < n; pass++) {
    let wSum = 0;
    let remSlots = 0;
    for (let i = 0; i < n; i++) {
      if (!fixed[i]) {
        wSum += Math.max(0, weights[i]);
        remSlots++;
      }
    }
    if (remSlots === 0) break;
    let clampedAny = false;
    for (let i = 0; i < n; i++) {
      if (fixed[i]) continue;
      const raw = wSum > 0 ? (remBudget * Math.max(0, weights[i])) / wSum : remBudget / remSlots;
      if (raw <= out[i]) {
        exact[i] = out[i];
        fixed[i] = true;
        remBudget -= out[i];
        clampedAny = true;
      } else {
        exact[i] = raw;
      }
    }
    if (!clampedAny) break;
  }

  const floored = exact.map((v, i) => Math.max(out[i], Math.floor(v)));
  let deficit = budget - floored.reduce((a, b) => a + b, 0);
  if (deficit > 0) {
    const order = Array.from({ length: n }, (_, i) => i).sort(
      (a, b) => (exact[b] - floored[b]) - (exact[a] - floored[a]),
    );
    let ptr = 0;
    while (deficit > 0 && order.length > 0) {
      floored[order[ptr % order.length]]++;
      deficit--;
      ptr++;
    }
  } else if (deficit < 0) {
    const order = Array.from({ length: n }, (_, i) => i).sort(
      (a, b) => (exact[a] - floored[a]) - (exact[b] - floored[b]),
    );
    for (const idx of order) {
      if (deficit >= 0) break;
      const slack = floored[idx] - out[idx];
      if (slack > 0) {
        const take = Math.min(slack, -deficit);
        floored[idx] -= take;
        deficit += take;
      }
    }
  }
  return floored;
}

function splitSegmentPieces(seg: SegmentAnchor): {
  rigidSmp: number;
  elasticSmp: number;
  minRigidSmp: number;
  locked: boolean;
} {
  const durSmp = Math.max(0, seg.end_smp - seg.start_smp);
  if (seg.stop_timing) {
    const st = seg.stop_timing;
    const relSmp = msToSamples(st.release_ms);
    const aspSmp = msToSamples(st.aspiration_ms);
    const cloSmp = Math.max(0, durSmp - relSmp - aspSmp);
    if (st.locked || !st.auto_generated) {
      // Release + aspiration + closure floor are rigid
      const rigidSmp = relSmp + aspSmp;
      const minClosureSmp = msToSamples(STOP_RIGID_FLOOR.closure_ms);
      return {
        rigidSmp: rigidSmp + minClosureSmp,
        elasticSmp: Math.max(0, cloSmp - minClosureSmp),
        minRigidSmp: st.locked ? durSmp : rigidSmp + minClosureSmp,
        locked: Boolean(st.locked),
      };
    }
    const minCloSmp = msToSamples(STOP_RIGID_FLOOR.closure_ms);
    const minRelSmp = msToSamples(STOP_RIGID_FLOOR.release_ms);
    return {
      rigidSmp: relSmp + aspSmp,
      elasticSmp: cloSmp,
      minRigidSmp: minCloSmp + minRelSmp,
      locked: false,
    };
  }
  if (!seg.elastic || seg.role === 'aspiration') {
    const floorMs = seg.role === 'rest' ? 0 : seg.role === 'aspiration' ? 10 : 15;
    return {
      rigidSmp: durSmp,
      elasticSmp: 0,
      minRigidSmp: Math.min(durSmp, msToSamples(floorMs)),
      locked: false,
    };
  }
  // Elastic segment keeps minimum 20 ms physiological vowel/continuant floor unless rest
  const minFloorSmp = seg.role === 'rest' ? 0 : msToSamples(20);
  return {
    rigidSmp: 0,
    elasticSmp: durSmp,
    minRigidSmp: Math.min(durSmp, minFloorSmp),
    locked: false,
  };
}

function retimeStopTiming(
  st: StopTiming,
  newDurSmp: number,
  options?: { singleSegmentDrag?: boolean; isAffricate?: boolean },
): Result<StopTiming> {
  const newDurMs = samplesToMs(newDurSmp);
  const relPlusAsp = st.release_ms + st.aspiration_ms;
  const minClosure = STOP_RIGID_FLOOR.closure_ms;
  const minRelease = STOP_RIGID_FLOOR.release_ms;

  if (newDurMs < minClosure + minRelease - 1e-6) {
    return fail({
      code: 'rigid_floor',
      field: 'stop_timing',
      value: newDurMs,
      allowed: { min: minClosure + minRelease, max: 3000, unit: 'ms' },
      hint: `触碰塞音刚性下限：闭塞至少 ${minClosure} ms + 释放至少 ${minRelease} ms（合计 ${(minClosure + minRelease).toFixed(1)} ms），无法压缩至 ${newDurMs.toFixed(1)} ms`,
    });
  }

  // Single-segment right-edge drag on an aspirated stop/affricate: scale closure and
  // (release + aspiration) proportionally so lengthening expands aspiration rather than only closure,
  // and mark `auto_generated: false` so timing policies never overwrite the user's manual boundary edit.
  if (
    options?.singleSegmentDrag &&
    st.aspiration_ms > 0 &&
    !st.locked
  ) {
    const origTotal = st.closure_ms + relPlusAsp;
    const postRatio = origTotal > 0 ? relPlusAsp / origTotal : 0.5;
    const maxPost = Math.max(minRelease, newDurMs - minClosure);
    const targetPost = Math.max(minRelease, Math.min(maxPost, newDurMs * postRatio));
    let release_ms: number;
    let aspiration_ms: number;
    if (options.isAffricate) {
      const relShare = relPlusAsp > 0 ? st.release_ms / relPlusAsp : 0.4;
      release_ms = Math.max(minRelease, Math.min(50, targetPost, targetPost * relShare));
      aspiration_ms = Math.max(0, Math.min(1000, targetPost - release_ms));
    } else {
      // Non-affricate aspirated plosive keeps its burst transient stable and gives the scaled share to aspiration.
      release_ms = Math.max(minRelease, Math.min(50, targetPost, st.release_ms));
      aspiration_ms = Math.max(0, Math.min(1000, targetPost - release_ms));
    }
    const closure_ms = Math.max(minClosure, newDurMs - release_ms - aspiration_ms);
    const vot_ms =
      st.vot_ms < 0
        ? -Math.min(Math.abs(st.vot_ms), closure_ms)
        : release_ms + aspiration_ms;
    return ok({
      ...st,
      closure_ms,
      release_ms,
      aspiration_ms,
      vot_ms,
      auto_generated: false,
    });
  }

  if (newDurMs >= minClosure + relPlusAsp) {
    // Rigid release & aspiration stay fixed; closure absorbs elastic change
    const newClosure = newDurMs - relPlusAsp;
    const newVot = st.vot_ms < 0 ? -Math.min(Math.abs(st.vot_ms), newClosure) : st.vot_ms;
    return ok({
      ...st,
      closure_ms: newClosure,
      vot_ms: newVot,
      ...(options?.singleSegmentDrag ? { auto_generated: false } : {}),
    });
  }

  if (st.locked || (!st.auto_generated && !options?.singleSegmentDrag)) {
    return fail({
      code: 'rigid_floor',
      field: 'stop_timing',
      value: newDurMs,
      allowed: { min: minClosure + relPlusAsp, max: 3000, unit: 'ms' },
      hint: `塞音释放与送气刚性段共需 ${relPlusAsp.toFixed(1)} ms，加上闭塞下限 ${minClosure} ms 至少需要 ${(minClosure + relPlusAsp).toFixed(1)} ms`,
    });
  }

  // Auto-generated stop (or explicit single-segment drag): compress proportionally respecting 10 ms closure / 1 ms release floors
  const origTotal = st.closure_ms + st.release_ms + st.aspiration_ms;
  const ratio = origTotal > 0 ? newDurMs / origTotal : 1;
  const closure_ms = Math.max(minClosure, st.closure_ms * ratio);
  const release_ms = Math.max(minRelease, st.release_ms * ratio);
  const aspiration_ms = Math.max(0, newDurMs - closure_ms - release_ms);
  const vot_ms = Math.max(-closure_ms, Math.min(release_ms + aspiration_ms, st.vot_ms * ratio));
  return ok({
    ...st,
    closure_ms,
    release_ms,
    aspiration_ms,
    vot_ms,
    ...(options?.singleSegmentDrag ? { auto_generated: false } : {}),
  });
}

function mapTimestamp(tSmp: number, mappings: readonly RetimeMappingEntry[]): number {
  let prev: RetimeMappingEntry | undefined;
  for (const m of mappings) {
    if (tSmp >= m.old_start_smp && tSmp <= m.old_end_smp) {
      const oldSpan = m.old_end_smp - m.old_start_smp;
      const newSpan = m.new_end_smp - m.new_start_smp;
      if (oldSpan <= 0) return m.new_start_smp;
      const u = (tSmp - m.old_start_smp) / oldSpan;
      return Math.round(m.new_start_smp + u * newSpan);
    }
    if (m.old_end_smp < tSmp && (!prev || m.old_end_smp >= prev.old_end_smp)) {
      prev = m;
    }
  }
  if (!prev) return tSmp;
  return tSmp + (prev.new_end_smp - prev.old_end_smp);
}

/**
 * Retime a syllable (or a specific segment within a syllable) inside `clip`,
 * shifting downstream syllables/segments & retiming ART/PHON/F0/PS consistently.
 */
export function retime(
  clip: Clip,
  request: RetimeBoundaryRequest,
  phonationAnchors: Readonly<Record<string, PhonationAnchor>> = {},
  f0Pins: readonly F0PinSegment[] = [],
): Result<RetimeResult> {
  const targetSyl = clip.syllables[request.syllable_id];
  if (!targetSyl) {
    return fail({
      code: 'not_found',
      field: 'syllable_id',
      value: request.syllable_id,
      hint: `未找到音节 ${request.syllable_id}`,
    });
  }

  if (!Number.isInteger(request.new_end_smp) || (request.new_start_smp !== undefined && !Number.isInteger(request.new_start_smp))) {
    return fail({
      code: 'validation_error',
      field: 'new_end_smp',
      value: request.new_end_smp,
      hint: '所有时间边界必须为 48 kHz 整数采样',
    });
  }
  if (request.new_start_smp !== undefined && request.new_start_smp < 0) {
    return fail({
      code: 'out_of_range',
      field: 'new_start_smp',
      value: request.new_start_smp,
      allowed: { min: 0, max: SAMPLE_RATE_HZ * 600, unit: 'smp' },
      hint: '起始采样 new_start_smp 不能为负数',
    });
  }

  const warnings: string[] = [];
  const mappings: RetimeMappingEntry[] = [];
  const newSyllables: Record<string, Syllable> = {};
  const sylOrder = [...clip.syllable_order];
  const targetIdx = sylOrder.indexOf(request.syllable_id);
  if (targetIdx < 0) {
    return fail({ code: 'not_found', field: 'syllable_id', hint: 'syllable_order 中不存在目标音节' });
  }

  let shiftAfterSmp = 0;

  for (let idx = 0; idx < sylOrder.length; idx++) {
    const sid = sylOrder[idx];
    const syl = clip.syllables[sid];
    const clonedSyl: Syllable = JSON.parse(JSON.stringify(syl));

    if (idx < targetIdx) {
      newSyllables[sid] = clonedSyl;
      mappings.push({
        old_start_smp: syl.start_smp,
        old_end_smp: syl.end_smp,
        new_start_smp: syl.start_smp,
        new_end_smp: syl.end_smp,
        elastic_scale: 1,
        rigid_scale: 1,
      });
      continue;
    }

    if (idx === targetIdx) {
      const newStart = request.new_start_smp ?? syl.start_smp;
      const newEnd = request.new_end_smp;
      if (newEnd <= newStart) {
        return fail({
          code: 'out_of_range',
          field: 'new_end_smp',
          value: newEnd,
          allowed: { min: newStart + 1, max: SAMPLE_RATE_HZ * 60, unit: 'smp' },
          hint: '区间结束采样必须大于起始采样',
        });
      }

      if (request.segment_id) {
        const segIdx = clonedSyl.segments.findIndex((s) => s.id === request.segment_id);
        if (segIdx < 0) {
          return fail({ code: 'not_found', field: 'segment_id', value: request.segment_id, hint: '未找到指定音段' });
        }
        const seg = clonedSyl.segments[segIdx];
        const segNewStart = request.new_start_smp ?? seg.start_smp;
        if (segIdx > 0 && segNewStart < clonedSyl.segments[segIdx - 1].end_smp) {
          return fail({
            code: 'validation_error',
            field: `segments.${seg.id}.start_smp`,
            hint: '音段起始采样不能早于前一音段结束位置',
          });
        }
        const segNewDur = newEnd - segNewStart;
        if (segNewDur <= 0) {
          return fail({ code: 'rigid_floor', field: 'segment_id', hint: '音段目标时长必须大于 0' });
        }
        if (seg.stop_timing) {
          const stRes = retimeStopTiming(seg.stop_timing, segNewDur, {
            singleSegmentDrag: true,
            isAffricate: isAffricateIpa(seg.ipa),
          });
          if (!stRes.ok) return stRes;
          seg.stop_timing = stRes.value;
        } else {
          const info = splitSegmentPieces(seg);
          if (segNewDur < info.minRigidSmp) {
            return fail({
              code: 'rigid_floor',
              field: `segments.${seg.id}`,
              value: samplesToMs(segNewDur),
              allowed: { min: samplesToMs(info.minRigidSmp), max: 60000, unit: 'ms' },
              hint: `音段 /${seg.ipa}/ 最小刚性保护时长为 ${samplesToMs(info.minRigidSmp).toFixed(1)} ms`,
            });
          }
        }
        const deltaSeg = newEnd - seg.end_smp;
        const oldSegEnd = seg.end_smp;
        for (let k = 0; k < segIdx; k++) {
          const prevSeg = clonedSyl.segments[k];
          mappings.push({
            old_start_smp: prevSeg.start_smp,
            old_end_smp: prevSeg.end_smp,
            new_start_smp: prevSeg.start_smp,
            new_end_smp: prevSeg.end_smp,
            elastic_scale: 1,
            rigid_scale: 1,
          });
        }
        seg.start_smp = segNewStart;
        seg.end_smp = newEnd;
        mappings.push({
          old_start_smp: syl.segments[segIdx].start_smp,
          old_end_smp: oldSegEnd,
          new_start_smp: seg.start_smp,
          new_end_smp: seg.end_smp,
          elastic_scale: (seg.end_smp - seg.start_smp) / Math.max(1, oldSegEnd - syl.segments[segIdx].start_smp),
          rigid_scale: 1,
        });
        for (let k = segIdx + 1; k < clonedSyl.segments.length; k++) {
          const s = clonedSyl.segments[k];
          const os = s.start_smp;
          const oe = s.end_smp;
          s.start_smp += deltaSeg;
          s.end_smp += deltaSeg;
          mappings.push({
            old_start_smp: os,
            old_end_smp: oe,
            new_start_smp: s.start_smp,
            new_end_smp: s.end_smp,
            elastic_scale: 1,
            rigid_scale: 1,
          });
        }
        clonedSyl.start_smp = clonedSyl.segments[0]?.start_smp ?? newStart;
        clonedSyl.end_smp = clonedSyl.segments[clonedSyl.segments.length - 1]?.end_smp ?? newEnd;
        shiftAfterSmp = clonedSyl.end_smp - syl.end_smp;
      } else {
        // Whole syllable retiming: preserve onset & obstruent durations first while scaling vowel nucleus + sonorant/nasal codas proportionally
        const newSylDur = newEnd - newStart;
        const segCount = clonedSyl.segments.length;
        const origDurs = clonedSyl.segments.map((s) => Math.max(1, s.end_smp - s.start_smp));
        const floors = clonedSyl.segments.map(segmentMinFloorSmp);
        const minRigidTotal = floors.reduce((a, b) => a + b, 0);

        if (newSylDur < minRigidTotal) {
          return fail({
            code: 'rigid_floor',
            field: `syllables.${syl.id}`,
            value: samplesToMs(newSylDur),
            allowed: { min: samplesToMs(minRigidTotal), max: 60000, unit: 'ms' },
            hint: `音节 "${syl.text}" 触碰刚性段下限（需至少 ${samplesToMs(minRigidTotal).toFixed(1)} ms，目标仅 ${samplesToMs(newSylDur).toFixed(1)} ms）`,
          });
        }

        const elasticFlags = clonedSyl.segments.map(isRhymeElasticSegment);
        const elasticIdx = elasticFlags.flatMap((flag, k) => (flag ? [k] : []));
        const fixedOrigSum = origDurs.reduce((sum, d, k) => sum + (elasticFlags[k] ? 0 : d), 0);
        const elasticOrigSum = origDurs.reduce((sum, d, k) => sum + (elasticFlags[k] ? d : 0), 0);
        const softElasticFloors = origDurs.map((d, k) =>
          elasticFlags[k] ? Math.max(floors[k], Math.min(d, Math.round(d * 0.5))) : d,
        );
        const kneeDur = softElasticFloors.reduce((a, b) => a + b, 0);

        let targetDurs: number[];
        let elasticScale = 1;
        let rigidScale = 1;

        if (elasticIdx.length > 0 && newSylDur >= kneeDur) {
          const elasticBudget = Math.max(0, newSylDur - fixedOrigSum);
          const elasticAlloc = allocateIntegerBudget(
            elasticIdx.map((k) => origDurs[k]),
            elasticIdx.map((k) => floors[k]),
            elasticBudget,
          );
          targetDurs = [...origDurs];
          elasticIdx.forEach((segIndex, allocIdx) => {
            targetDurs[segIndex] = elasticAlloc[allocIdx];
          });
          elasticScale = elasticOrigSum > 0 ? elasticBudget / elasticOrigSum : 1;
        } else if (elasticIdx.length > 0) {
          const t = (newSylDur - minRigidTotal) / Math.max(1, kneeDur - minRigidTotal);
          const blendedWeights = origDurs.map((_, k) => floors[k] + (softElasticFloors[k] - floors[k]) * t);
          targetDurs = allocateIntegerBudget(blendedWeights, floors, newSylDur);
          elasticScale = elasticOrigSum > 0
            ? elasticIdx.reduce((sum, k) => sum + targetDurs[k], 0) / elasticOrigSum
            : 1;
          rigidScale = fixedOrigSum > 0
            ? targetDurs.reduce((sum, d, k) => sum + (elasticFlags[k] ? 0 : d), 0) / fixedOrigSum
            : 1;
        } else {
          targetDurs = allocateIntegerBudget(origDurs, floors, newSylDur);
          rigidScale = newSylDur / Math.max(1, fixedOrigSum);
        }

        if (targetDurs.some((d, k) => !elasticFlags[k] && d < origDurs[k])) {
          warnings.push(`音节 "${syl.text}" 时长紧凑，开头辅音及刚性段已按比例协同压缩`);
        }

        let cur = newStart;
        for (let k = 0; k < segCount; k++) {
          const seg = clonedSyl.segments[k];
          const oldStart = seg.start_smp;
          const oldEnd = seg.end_smp;
          const targetDur = targetDurs[k];
          if (seg.stop_timing) {
            const stRes = retimeStopTiming(seg.stop_timing, targetDur);
            if (!stRes.ok) return stRes;
            seg.stop_timing = stRes.value;
          }
          seg.start_smp = cur;
          seg.end_smp = cur + targetDur;
          cur = seg.end_smp;
          mappings.push({
            old_start_smp: oldStart,
            old_end_smp: oldEnd,
            new_start_smp: seg.start_smp,
            new_end_smp: seg.end_smp,
            elastic_scale: elasticFlags[k] ? targetDur / Math.max(1, origDurs[k]) : 1,
            rigid_scale: elasticFlags[k] ? 1 : targetDur / Math.max(1, origDurs[k]),
          });
        }
        clonedSyl.start_smp = newStart;
        clonedSyl.end_smp = cur;
        shiftAfterSmp = clonedSyl.end_smp - syl.end_smp;
      }

      // Scale F0 qTA dynamic targets inside retimed syllable by each span's own duration ratio: m' = m * D_span / D_span'
      for (const tSpan of clonedSyl.targets) {
        const oldSpanStart = tSpan.start_smp;
        const oldSpanEnd = tSpan.end_smp;
        tSpan.start_smp = mapTimestamp(oldSpanStart, mappings);
        tSpan.end_smp = Math.max(tSpan.start_smp + 1, mapTimestamp(oldSpanEnd, mappings));
        const slopeRatio = (oldSpanEnd - oldSpanStart) / Math.max(1, tSpan.end_smp - tSpan.start_smp);
        for (const src of ['user', 'transfer', 'score', 'default'] as const) {
          const cand = tSpan.candidates[src];
          if (cand) {
            cand.m_st_per_s = cand.m_st_per_s * slopeRatio;
          }
        }
      }

      newSyllables[sid] = clonedSyl;
    } else {
      // Downstream syllables ripple shift rigidly by shiftAfterSmp
      clonedSyl.start_smp += shiftAfterSmp;
      clonedSyl.end_smp += shiftAfterSmp;
      for (const seg of clonedSyl.segments) {
        const os = seg.start_smp;
        const oe = seg.end_smp;
        seg.start_smp += shiftAfterSmp;
        seg.end_smp += shiftAfterSmp;
        mappings.push({
          old_start_smp: os,
          old_end_smp: oe,
          new_start_smp: seg.start_smp,
          new_end_smp: seg.end_smp,
          elastic_scale: 1,
          rigid_scale: 1,
        });
      }
      for (const tSpan of clonedSyl.targets) {
        tSpan.start_smp += shiftAfterSmp;
        tSpan.end_smp += shiftAfterSmp;
      }
      newSyllables[sid] = clonedSyl;
    }
  }

  const firstSylId = sylOrder[0];
  const firstSylStart = firstSylId ? newSyllables[firstSylId]?.start_smp : undefined;
  const newClipStart = firstSylStart !== undefined ? Math.min(clip.start_smp, firstSylStart) : clip.start_smp;
  const lastSylId = sylOrder[sylOrder.length - 1];
  const lastSylEnd = lastSylId ? newSyllables[lastSylId]?.end_smp : undefined;
  const newClipEnd = Math.max(
    newClipStart + 1,
    lastSylEnd !== undefined ? Math.max(clip.end_smp + shiftAfterSmp, lastSylEnd) : clip.end_smp + shiftAfterSmp,
  );
  const newClip: Clip = {
    ...clip,
    start_smp: newClipStart,
    end_smp: newClipEnd,
    syllables: newSyllables,
  };

  // Retime PHON discrete phonation anchors along the mapping
  const nextAnchors: Record<string, PhonationAnchor> = {};
  for (const [id, anc] of Object.entries(phonationAnchors)) {
    nextAnchors[id] = {
      ...anc,
      t_smp: Math.max(0, mapTimestamp(anc.t_smp, mappings)),
    };
  }

  // Retime F0 pin segments along the mapping
  const nextPins: F0PinSegment[] = f0Pins.map((pin) => {
    const mappedStart = Math.max(0, mapTimestamp(pin.start_smp, mappings));
    const mappedEnd = Math.max(mappedStart + 1, mapTimestamp(pin.end_smp, mappings));
    return {
      ...pin,
      start_smp: mappedStart,
      end_smp: mappedEnd,
      points: pin.points.map((pt) => ({
        ...pt,
        t_smp: Math.max(0, mapTimestamp(pt.t_smp, mappings)),
      })),
    };
  });

  return ok({
    clip: newClip,
    phonation_anchors: nextAnchors,
    f0_pins: nextPins,
    mappings,
    warnings,
  });
}
