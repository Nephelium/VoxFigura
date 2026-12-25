import {
  samplesToMs,
  type Clip,
  type PoseOverride,
  type SegmentAnchor,
  type Syllable,
} from '@vocalcut/core';
import {
  STOP_RIGID_MIN_MS,
  computeRimeReplacement,
  extractCoreNucleus,
  isMedialOrGlidePhone,
  replacementKindForOperation,
  selectRepresentativePreviews,
  stripRedundantHomorganicGlide,
  stripTrailingDiphthongOffglide,
  validateReplacementIpaInput,
  type BatchSkipReason,
  type BatchTransformPreviewItem,
  type PhonemeBatchOperation,
} from '@/components/studio/arranger-phoneme-batch';
import { syncSyllableTextFromSegments } from '@/components/research/annotation-edit';
import {
  buildSegmentsForSyllable,
  findSyllableNucleusIndex,
  replaceSegmentIpa,
} from '@/components/research/research-utils';
import { isSyllableFinalGlottalStop, phoneTraits } from '@/data/ipa-segments';
import { speechPhoneDurations } from '@/data/speech-timing';
import { t } from '@/i18n';

export type ClipBatchTransformPlan =
  | {
      ok: true;
      changedCount: number;
      skippedCount: number;
      previews: BatchTransformPreviewItem[];
      allPreviews: BatchTransformPreviewItem[];
      nextClip: Clip;
      touchedSyllableIds: string[];
    }
  | { ok: false; error: string };

export interface ClipPhonemeBatchOptions {
  targetSyllableIds?: ReadonlySet<string>;
  speaker?: string;
  originalSnapshots?: ReadonlyMap<string, Syllable>;
}

const CHAO_BARS = '˩˨˧˦˥';

/** Deep-clone a Syllable for lossless pre-experiment snapshot storage. */
export function cloneSyllableSnapshot(syl: Syllable): Syllable {
  return JSON.parse(JSON.stringify(syl)) as Syllable;
}

/** True when a syllable has no speech segments (only `sil` / `rest` segments or empty). */
export function isClipRestSyllable(syl: Syllable): boolean {
  return !syl.segments.length || syl.segments.every((seg) => seg.role === 'rest' || seg.ipa === 'sil');
}

/** True when a syllable can participate in phoneme batch operations (speech syllable or muted experiment snapshot). */
export function isBatchableClipSyllable(
  syl: Syllable,
  originalSnapshots?: ReadonlyMap<string, Syllable>,
): boolean {
  return !isClipRestSyllable(syl) || Boolean(originalSnapshots?.has(syl.id));
}

/** Count valid batchable syllables in a clip (excluding native pause/silence syllables). */
export function countBatchableClipSyllables(
  clip: Clip | null | undefined,
  originalSnapshots?: ReadonlyMap<string, Syllable>,
): number {
  if (!clip) return 0;
  let count = 0;
  for (const id of clip.syllable_order) {
    const syl = clip.syllables[id];
    if (syl && isBatchableClipSyllable(syl, originalSnapshots)) count++;
  }
  return count;
}

function formatToneSuffix(syl: Syllable): string {
  const levels = (syl.tone_levels ?? '').trim();
  if (!levels) return '';
  let out = '';
  for (const ch of levels) {
    if (ch >= '1' && ch <= '5') {
      out += CHAO_BARS[Number(ch) - 1] ?? '';
    }
  }
  return out;
}

function formatPhonesPreview(phones: readonly string[], syl: Syllable): string {
  return `${phones.join('')}${formatToneSuffix(syl)}`;
}

function splitLeadingRestSegments(segments: readonly SegmentAnchor[]): {
  leadingRest: SegmentAnchor[];
  speech: SegmentAnchor[];
} {
  let idx = 0;
  while (idx < segments.length && (segments[idx].role === 'rest' || segments[idx].ipa === 'sil')) {
    idx++;
  }
  return {
    leadingRest: segments.slice(0, idx),
    speech: segments.slice(idx),
  };
}

function analyzeSpeechPhones(phones: readonly string[]): {
  consonantOnsetEnd: number;
  nucleusIndex: number;
  codaStart: number;
} {
  const nucleusIndex = Math.max(0, Math.min(phones.length - 1, findSyllableNucleusIndex(phones)));
  let consonantOnsetEnd = nucleusIndex;
  while (consonantOnsetEnd > 0 && isMedialOrGlidePhone(phones[consonantOnsetEnd - 1])) {
    consonantOnsetEnd--;
  }
  return {
    consonantOnsetEnd,
    nucleusIndex,
    codaStart: nucleusIndex + 1,
  };
}

function extractSavedPose(seg: SegmentAnchor): {
  ipa: string;
  params19: readonly number[];
  extras?: Partial<import('@/data/ptb-ipa-presets').TractPoseExtras>;
} {
  const extras: Partial<import('@/data/ptb-ipa-presets').TractPoseExtras> = {};
  if (seg.lip_width !== undefined) extras.lip_width = seg.lip_width;
  if (seg.larynx_height_cm !== undefined) extras.larynx_height = seg.larynx_height_cm;
  if (seg.manual_root !== undefined) extras.manual_root = seg.manual_root;
  if (seg.tongue_shape && seg.tongue_shape.length === 4) {
    extras.tongue_shape = [seg.tongue_shape[0], seg.tongue_shape[1], seg.tongue_shape[2], seg.tongue_shape[3]];
  }
  if (seg.lip_shape && seg.lip_shape.length === 4) {
    extras.lip_shape = [seg.lip_shape[0], seg.lip_shape[1], seg.lip_shape[2], seg.lip_shape[3]];
  }
  return {
    ipa: seg.ipa,
    params19: Array.isArray(seg.params) && seg.params.length === 19 ? [...seg.params] : [],
    extras,
  };
}

function validateBuiltStopFloors(
  sylLabel: string,
  segments: readonly SegmentAnchor[],
): { ok: true } | { ok: false; error: string } {
  for (const seg of segments) {
    if (seg.role === 'rest' || seg.ipa === 'sil') continue;
    if (!phoneTraits(seg.ipa).stop) continue;
    const durMs = samplesToMs(seg.end_smp - seg.start_smp);
    if (durMs < STOP_RIGID_MIN_MS - 1e-3) {
      return {
        ok: false,
        error: t('studio.pbatch.errStopMinMs', {
          char: sylLabel,
          phone: seg.ipa,
          ms: durMs.toFixed(1),
          minMs: STOP_RIGID_MIN_MS,
        }),
      };
    }
  }
  return { ok: true };
}

function applyCheckedCodaMeta(syl: Syllable, phones: readonly string[]): void {
  if (isSyllableFinalGlottalStop(phones)) {
    syl.coda_release = 'glottal';
    return;
  }
  const lastPhone = phones.at(-1);
  if (lastPhone) {
    const tr = phoneTraits(lastPhone);
    if (tr.stop && tr.unreleased) {
      syl.checked = true;
      syl.coda_release = 'unreleased';
      return;
    }
  }
  if (syl.checked) {
    syl.checked = false;
    syl.coda_release = undefined;
  } else if (syl.coda_release === 'glottal' || syl.coda_release === 'unreleased') {
    syl.coda_release = undefined;
  }
}

function syncNucleusIndexAndRoles(
  segments: SegmentAnchor[],
  leadingRestCount: number,
): number {
  const speechPhones = segments.slice(leadingRestCount).map((s) => s.ipa);
  if (!speechPhones.length) return 0;
  const localNucIdx = findSyllableNucleusIndex(speechPhones);
  const absNucIdx = leadingRestCount + localNucIdx;
  for (let i = 0; i < segments.length; i++) {
    const seg = segments[i];
    if (i < leadingRestCount || seg.ipa === 'sil') {
      seg.role = 'rest';
      seg.voiced = false;
      seg.elastic = false;
      continue;
    }
    const localIdx = i - leadingRestCount;
    const role: SegmentAnchor['role'] =
      localIdx < localNucIdx ? 'onset' : localIdx === localNucIdx ? 'nucleus' : 'coda';
    const tr = phoneTraits(seg.ipa);
    seg.role = role;
    seg.elastic = !tr.stop && (role === 'nucleus' || (role === 'coda' && (tr.vowel || tr.nasal || tr.sonorant)));
  }
  return Math.max(0, Math.min(segments.length - 1, absNucIdx));
}

function remapPoseOverrides(
  poses: readonly PoseOverride[] | undefined,
  oldToNewIndex: ReadonlyMap<number, { newIndex: number; newId: string }>,
  oldSegIds: readonly string[],
): PoseOverride[] {
  if (!poses?.length) return [];
  const next: PoseOverride[] = [];
  for (const pose of poses) {
    let oldIdx = pose.seg_index;
    if (pose.seg_id) {
      const byId = oldSegIds.indexOf(pose.seg_id);
      if (byId >= 0) oldIdx = byId;
    }
    const mapped = oldToNewIndex.get(oldIdx);
    if (!mapped) continue;
    next.push({
      ...pose,
      seg_index: mapped.newIndex,
      seg_id: mapped.newId,
    });
  }
  return next;
}

function displayLabelForSyllable(syl: Syllable): string {
  const trimmed = (syl.text ?? '').trim();
  return trimmed || syl.ipa.join('') || syl.id;
}

/**
 * Pure planner for Synthesis page (`Clip`) phoneme batch operations.
 * Never mutates the input clip or snapshot map; preserves syllable timing `[start_smp, end_smp)`,
 * F0 qTA targets, F0 residual curves, VoQS glottis mixes, and enforces the 11 ms rigid stop floor strictly.
 */
export function planClipPhonemeBatchTransform(
  clip: Clip,
  op: PhonemeBatchOperation,
  options: ClipPhonemeBatchOptions = {},
): ClipBatchTransformPlan {
  let validatedPhones: string[] = [];
  if (op.kind === 'replace_onset' || op.kind === 'replace_syllable' || op.kind === 'replace_coda' || op.kind === 'replace_rime') {
    const v = validateReplacementIpaInput(op.replacementIpa, replacementKindForOperation(op.kind));
    if (!v.ok) return v;
    validatedPhones = v.phones;
  }

  const speaker = options.speaker ?? 'JD2';
  const nextClip = JSON.parse(JSON.stringify(clip)) as Clip;
  const allPreviews: BatchTransformPreviewItem[] = [];
  const touchedSyllableIds: string[] = [];
  let changedCount = 0;
  let skippedCount = 0;

  for (const sylId of nextClip.syllable_order) {
    if (options.targetSyllableIds && !options.targetSyllableIds.has(sylId)) continue;
    const syl = nextClip.syllables[sylId];
    if (!syl) continue;

    const snapshot = options.originalSnapshots?.get(sylId);
    if (!isBatchableClipSyllable(syl, options.originalSnapshots)) continue;

    const sylLabel = displayLabelForSyllable(syl);
    const currentlyMuted = isClipRestSyllable(syl);

    if (op.kind === 'mute_syllable') {
      if (currentlyMuted) {
        const snapPhones = snapshot ? splitLeadingRestSegments(snapshot.segments).speech.map((s) => s.ipa) : [];
        skippedCount++;
        allPreviews.push({
          rowId: sylId,
          char: sylLabel,
          beforeIpa: snapPhones.length ? formatPhonesPreview(snapPhones, snapshot!) : t('studio.pbatch.silLabel'),
          afterIpa: t('studio.pbatch.silLabel'),
          changed: false,
          muted: true,
          skipReason: 'unchanged',
        });
        continue;
      }

      const { speech } = splitLeadingRestSegments(syl.segments);
      const beforePhones = speech.map((s) => s.ipa);
      const silSegments = buildSegmentsForSyllable(syl.id, ['sil'], syl.start_smp, syl.end_smp, speaker);
      syl.segments = silSegments;
      syl.ipa = ['sil'];
      syl.nucleus_index = 0;
      syl.checked = false;
      syl.coda_release = undefined;
      syl.overrides = {
        ...syl.overrides,
        poses: [],
        pressure: [
          { u: 0, pressure_pa: 0 },
          { u: 1, pressure_pa: 0 },
        ],
      };

      changedCount++;
      touchedSyllableIds.push(sylId);
      allPreviews.push({
        rowId: sylId,
        char: sylLabel,
        beforeIpa: formatPhonesPreview(beforePhones, syl),
        afterIpa: t('studio.pbatch.silLabel'),
        changed: true,
        muted: true,
      });
      continue;
    }

    // For non-mute operations on a previously muted syllable, source phones from its pre-experiment snapshot
    const sourceSyl = currentlyMuted && snapshot ? snapshot : syl;
    const { leadingRest, speech: speechSegs } = splitLeadingRestSegments(sourceSyl.segments);
    const phones = speechSegs.map((s) => s.ipa);

    if (!phones.length) {
      skippedCount++;
      allPreviews.push({
        rowId: sylId,
        char: sylLabel,
        beforeIpa: '',
        afterIpa: '',
        changed: false,
        skipReason: 'missing_ipa',
      });
      continue;
    }

    const baseBeforePreview = formatPhonesPreview(phones, sourceSyl);
    const { consonantOnsetEnd, nucleusIndex, codaStart } = analyzeSpeechPhones(phones);

    let nextPhones: string[] = phones;
    let skipReason: BatchSkipReason | undefined;
    let useKeepSilenceGap = false;
    let deletedOnsetCount = 0;
    let rimeKeptCount = 0;
    let preserveBounds = false;

    if (op.kind === 'delete_onset') {
      const onsetEnd = op.boundary === 'consonant_only' ? consonantOnsetEnd : nucleusIndex;
      if (onsetEnd <= 0 || onsetEnd >= phones.length) {
        skipReason = 'zero_onset';
      } else {
        nextPhones = phones.slice(onsetEnd);
        deletedOnsetCount = onsetEnd;
        useKeepSilenceGap = op.timingMode === 'keep_silence_gap';
      }
    } else if (op.kind === 'replace_onset') {
      const onsetEnd = op.boundary === 'consonant_only' ? consonantOnsetEnd : nucleusIndex;
      if (onsetEnd <= 0 && !op.includeZeroOnset) {
        skipReason = 'zero_onset';
      } else {
        const rawRime = phones.slice(onsetEnd);
        const cleanRime = stripRedundantHomorganicGlide(rawRime, onsetEnd === 0, op.boundary);
        nextPhones = [...validatedPhones, ...cleanRime];
        if (
          op.preserveEqualLengthBoundaries
          && !currentlyMuted
          && leadingRest.length === 0
          && nextPhones.length === speechSegs.length
        ) {
          for (let k = 0; k < nextPhones.length; k++) {
            if (!phoneTraits(nextPhones[k]).stop) continue;
            const segMs = samplesToMs(speechSegs[k].end_smp - speechSegs[k].start_smp);
            if (segMs < STOP_RIGID_MIN_MS - 1e-3) {
              return {
                ok: false,
                error: t('studio.pbatch.errStopMinMs', {
                  char: sylLabel,
                  phone: nextPhones[k],
                  ms: segMs.toFixed(1),
                  minMs: STOP_RIGID_MIN_MS,
                }),
              };
            }
          }
          preserveBounds = true;
        }
      }
    } else if (op.kind === 'replace_syllable') {
      nextPhones = [...validatedPhones];
    } else if (op.kind === 'replace_rime') {
      const rime = computeRimeReplacement(phones, consonantOnsetEnd, nucleusIndex, validatedPhones, op.keepMedial);
      nextPhones = rime.phones;
      rimeKeptCount = rime.keptCount;
    } else if (op.kind === 'keep_nucleus_only') {
      const core = extractCoreNucleus(phones[nucleusIndex], op.splitMergedDiphthong !== false);
      nextPhones = [core];
    } else if (op.kind === 'delete_coda') {
      const splitDiph = op.splitMergedDiphthong !== false;
      const hasCodaPhones = codaStart < phones.length;
      const nucSplit = stripTrailingDiphthongOffglide(phones[nucleusIndex], splitDiph);
      if (!hasCodaPhones && !nucSplit.hadOffglide) {
        skipReason = 'no_coda';
      } else {
        nextPhones = [...phones.slice(0, nucleusIndex), nucSplit.head];
      }
    } else if (op.kind === 'replace_coda') {
      const splitDiph = op.splitMergedDiphthong !== false;
      const nucSplit = stripTrailingDiphthongOffglide(phones[nucleusIndex], splitDiph);
      nextPhones = [...phones.slice(0, nucleusIndex), nucSplit.head, ...validatedPhones];
    }

    if (skipReason) {
      skippedCount++;
      allPreviews.push({
        rowId: sylId,
        char: sylLabel,
        beforeIpa: baseBeforePreview,
        afterIpa: baseBeforePreview,
        changed: false,
        skipReason,
      });
      continue;
    }

    const samePhones =
      nextPhones.length === phones.length && nextPhones.every((p, idx) => p === phones[idx]);
    if (samePhones && !currentlyMuted && leadingRest.length === 0) {
      skippedCount++;
      allPreviews.push({
        rowId: sylId,
        char: sylLabel,
        beforeIpa: baseBeforePreview,
        afterIpa: baseBeforePreview,
        changed: false,
        skipReason: 'unchanged',
      });
      continue;
    }

    const prevSegIds = sourceSyl.segments.map((s) => s.id);
    const oldSpeechOffset = leadingRest.length;
    let nextSegments: SegmentAnchor[] = [];
    let nextPoses: PoseOverride[] = [];
    let leadingSilenceMs: number | undefined;

    if (op.kind === 'delete_onset' && useKeepSilenceGap) {
      const keptSegs = speechSegs.slice(deletedOnsetCount);
      const firstKept = keptSegs[0];
      const gapStartSmp = syl.start_smp;
      const sourceSpan = Math.max(1, sourceSyl.end_smp - sourceSyl.start_smp);
      const targetSpan = Math.max(1, syl.end_smp - syl.start_smp);
      const sameSpanAsSource = sourceSyl.start_smp === syl.start_smp && sourceSyl.end_smp === syl.end_smp;
      const gapEndSmp = firstKept
        ? (sameSpanAsSource
            ? firstKept.start_smp
            : Math.round(syl.start_smp + ((firstKept.start_smp - sourceSyl.start_smp) / sourceSpan) * targetSpan))
        : syl.start_smp;
      if (firstKept && gapEndSmp > gapStartSmp && gapEndSmp < syl.end_smp) {
        const restSeg = buildSegmentsForSyllable(syl.id, ['sil'], gapStartSmp, gapEndSmp, speaker)[0];
        restSeg.id = `${syl.id}_seg_0`;
        const oldToNew = new Map<number, { newIndex: number; newId: string }>();
        let clonedKept: SegmentAnchor[];
        if (sameSpanAsSource) {
          clonedKept = keptSegs.map((seg, idx) => {
            const newIndex = idx + 1;
            const newId = `${syl.id}_seg_${newIndex}`;
            oldToNew.set(oldSpeechOffset + deletedOnsetCount + idx, { newIndex, newId });
            return {
              ...JSON.parse(JSON.stringify(seg)) as SegmentAnchor,
              id: newId,
            };
          });
        } else {
          const keptRatios = keptSegs.map((s) => Math.max(1, s.end_smp - s.start_smp));
          const keptPoses = keptSegs.map(extractSavedPose);
          clonedKept = buildSegmentsForSyllable(syl.id, nextPhones, gapEndSmp, syl.end_smp, speaker, undefined, {
            segmentRatios: keptRatios,
            segmentPoses: keptPoses,
          }).map((seg, idx) => {
            const newIndex = idx + 1;
            const newId = `${syl.id}_seg_${newIndex}`;
            oldToNew.set(oldSpeechOffset + deletedOnsetCount + idx, { newIndex, newId });
            return { ...seg, id: newId };
          });
        }
        nextSegments = [restSeg, ...clonedKept];
        nextPoses = remapPoseOverrides(sourceSyl.overrides.poses, oldToNew, prevSegIds);
        const ms = Math.round(samplesToMs(gapEndSmp - gapStartSmp));
        leadingSilenceMs = ms > 0 ? ms : undefined;
      } else {
        // Fallback to proportional fill if kept segment already starts at syl.start_smp
        const keptRatios = keptSegs.map((s) => Math.max(1, s.end_smp - s.start_smp));
        const keptPoses = keptSegs.map(extractSavedPose);
        nextSegments = buildSegmentsForSyllable(syl.id, nextPhones, syl.start_smp, syl.end_smp, speaker, undefined, {
          segmentRatios: keptRatios,
          segmentPoses: keptPoses,
        });
        const oldToNew = new Map<number, { newIndex: number; newId: string }>();
        keptSegs.forEach((_, idx) => {
          oldToNew.set(oldSpeechOffset + deletedOnsetCount + idx, {
            newIndex: idx,
            newId: `${syl.id}_seg_${idx}`,
          });
        });
        nextPoses = remapPoseOverrides(sourceSyl.overrides.poses, oldToNew, prevSegIds);
      }
    } else if (op.kind === 'delete_onset') {
      // fill_note ("韵母补齐音节"): preserve kept segments' relative proportions & tract poses across full syllable span
      const keptSegs = speechSegs.slice(deletedOnsetCount);
      const keptRatios = keptSegs.map((s) => Math.max(1, s.end_smp - s.start_smp));
      const keptPoses = keptSegs.map(extractSavedPose);
      nextSegments = buildSegmentsForSyllable(syl.id, nextPhones, syl.start_smp, syl.end_smp, speaker, undefined, {
        segmentRatios: keptRatios,
        segmentPoses: keptPoses,
      });
      const oldToNew = new Map<number, { newIndex: number; newId: string }>();
      keptSegs.forEach((_, idx) => {
        oldToNew.set(oldSpeechOffset + deletedOnsetCount + idx, {
          newIndex: idx,
          newId: `${syl.id}_seg_${idx}`,
        });
      });
      nextPoses = remapPoseOverrides(sourceSyl.overrides.poses, oldToNew, prevSegIds);
    } else if (
      op.kind === 'replace_rime'
      && rimeKeptCount > 0
      && !currentlyMuted
      && leadingRest.length === 0
      && rimeKeptCount < nextPhones.length
    ) {
      // Rime replacement keeps the onset's measured duration and tract poses; the new rime fills the rest of the syllable.
      const keptSegs = speechSegs.slice(0, rimeKeptCount);
      const keptWidths = keptSegs.map((s) => Math.max(1, s.end_smp - s.start_smp));
      const keptSmp = keptWidths.reduce((a, b) => a + b, 0);
      const remainSmp = Math.max(1, syl.end_smp - syl.start_smp) - keptSmp;
      const rimeMs = speechPhoneDurations(nextPhones.slice(rimeKeptCount));
      const rimeMsSum = rimeMs.reduce((a, b) => a + b, 0);
      if (remainSmp > 0 && rimeMsSum > 0) {
        nextSegments = buildSegmentsForSyllable(syl.id, nextPhones, syl.start_smp, syl.end_smp, speaker, undefined, {
          segmentRatios: [...keptWidths, ...rimeMs.map((ms) => Math.max(1, (remainSmp * ms) / rimeMsSum))],
          segmentPoses: keptSegs.map(extractSavedPose),
        });
        const oldToNew = new Map<number, { newIndex: number; newId: string }>();
        keptSegs.forEach((_, idx) => {
          oldToNew.set(idx, { newIndex: idx, newId: `${syl.id}_seg_${idx}` });
        });
        nextPoses = remapPoseOverrides(sourceSyl.overrides.poses, oldToNew, prevSegIds);
      } else {
        nextSegments = buildSegmentsForSyllable(syl.id, nextPhones, syl.start_smp, syl.end_smp, speaker, undefined, {
          speechPhoneMs: speechPhoneDurations(nextPhones),
        });
        nextPoses = [];
      }
    } else if (preserveBounds) {
      const oldToNew = new Map<number, { newIndex: number; newId: string }>();
      nextSegments = speechSegs.map((seg, idx) => {
        const targetIpa = nextPhones[idx];
        const newId = `${syl.id}_seg_${idx}`;
        if (targetIpa === seg.ipa) {
          oldToNew.set(idx, { newIndex: idx, newId });
          return {
            ...JSON.parse(JSON.stringify(seg)) as SegmentAnchor,
            id: newId,
          };
        }
        const replaced = replaceSegmentIpa(seg, targetIpa, speaker);
        return {
          ...replaced,
          id: newId,
        };
      });
      nextPoses = remapPoseOverrides(sourceSyl.overrides.poses, oldToNew, prevSegIds);
    } else {
      nextSegments = buildSegmentsForSyllable(syl.id, nextPhones, syl.start_smp, syl.end_smp, speaker, undefined, {
        speechPhoneMs: speechPhoneDurations(nextPhones),
      });
      nextPoses = [];
    }

    const stopCheck = validateBuiltStopFloors(sylLabel, nextSegments);
    if (!stopCheck.ok) return stopCheck;

    const leadingRestCount = nextSegments.findIndex((seg) => seg.role !== 'rest' && seg.ipa !== 'sil');
    const safeLeadingRestCount = leadingRestCount < 0 ? 0 : leadingRestCount;
    syl.segments = nextSegments;
    syl.nucleus_index = syncNucleusIndexAndRoles(syl.segments, safeLeadingRestCount);
    syl.overrides = {
      ...syl.overrides,
      poses: nextPoses,
      pressure: currentlyMuted
        ? (snapshot ? JSON.parse(JSON.stringify(snapshot.overrides.pressure)) : [])
        : syl.overrides.pressure,
    };
    applyCheckedCodaMeta(syl, nextPhones);
    syncSyllableTextFromSegments(syl, phones);

    changedCount++;
    touchedSyllableIds.push(sylId);
    const afterPreview = formatPhonesPreview(nextPhones, syl);
    allPreviews.push({
      rowId: sylId,
      char: sylLabel,
      beforeIpa: currentlyMuted ? t('studio.pbatch.wasMuted', { ipa: baseBeforePreview }) : baseBeforePreview,
      afterIpa: leadingSilenceMs
        ? t('studio.pbatch.leadingSilence', { ms: leadingSilenceMs, ipa: afterPreview })
        : afterPreview,
      changed: true,
      leadingSilenceMs,
    });
  }

  return {
    ok: true,
    changedCount,
    skippedCount,
    previews: selectRepresentativePreviews(allPreviews, 5),
    allPreviews,
    nextClip,
    touchedSyllableIds,
  };
}

/** Restore original pre-experiment syllable snapshots back onto the clip without mutating inputs. */
export function planRestoreClipExperimentSyllables(
  clip: Clip,
  originalSnapshots: ReadonlyMap<string, Syllable>,
  targetSyllableIds?: ReadonlySet<string>,
): {
  ok: true;
  changedCount: number;
  skippedCount: number;
  restoredSyllableIds: string[];
  nextClip: Clip;
} {
  const nextClip = JSON.parse(JSON.stringify(clip)) as Clip;
  const restoredSyllableIds: string[] = [];
  let changedCount = 0;
  let skippedCount = 0;

  for (const sylId of nextClip.syllable_order) {
    if (targetSyllableIds && !targetSyllableIds.has(sylId)) continue;
    const currentSyl = nextClip.syllables[sylId];
    const snapshot = originalSnapshots.get(sylId);
    if (!currentSyl || !snapshot) {
      skippedCount++;
      continue;
    }
    const restored = cloneSyllableSnapshot(snapshot);
    // If the user rescaled or moved the syllable after the batch edit, keep current syllable span intact
    // when boundaries match; otherwise restore exact snapshot directly when span matches.
    if (restored.start_smp === currentSyl.start_smp && restored.end_smp === currentSyl.end_smp) {
      nextClip.syllables[sylId] = restored;
    } else {
      const oldSpan = Math.max(1, restored.end_smp - restored.start_smp);
      const newSpan = Math.max(1, currentSyl.end_smp - currentSyl.start_smp);
      const segCount = restored.segments.length;
      let cursor = currentSyl.start_smp;
      restored.segments = restored.segments.map((seg, idx) => {
        const s0 = cursor;
        const relEnd = (seg.end_smp - restored.start_smp) / oldSpan;
        const s1 = idx === segCount - 1
          ? currentSyl.end_smp
          : Math.min(currentSyl.end_smp - (segCount - 1 - idx), Math.max(s0 + 1, Math.round(currentSyl.start_smp + relEnd * newSpan)));
        cursor = s1;
        return { ...seg, start_smp: s0, end_smp: s1 };
      });
      restored.start_smp = currentSyl.start_smp;
      restored.end_smp = currentSyl.end_smp;
      nextClip.syllables[sylId] = restored;
    }
    changedCount++;
    restoredSyllableIds.push(sylId);
  }

  return {
    ok: true,
    changedCount,
    skippedCount,
    restoredSyllableIds,
    nextClip,
  };
}
