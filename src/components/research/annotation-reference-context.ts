import { shallowRef } from 'vue';
import type { Clip, VcProject } from '@vocalcut/core';
import type { AnnotationControlReference } from './annotation-audio';
import type { AnnotationTractFrame } from './annotation-edit';
import { effectiveSpeakerBaseF0Hz } from '@/data/synthesis-speaker';
import { voiceRenderMode } from '@/data/voice-renderer';

export const annotationSource = shallowRef<{
  projectId: string;
  baseline: Clip;
  controls: string;
  origin?: import('@/data/workspace-transfer').WorkspaceAudio['stageOrigin'];
  target?: import('@/data/workspace-transfer').WorkspaceAudio['stageAudioTrack'];
  rows?: number[][];
  m33Rows?: number[][];
  m33F0?: number[];
  m33Voiced?: number[];
  speakerWavBase64?: string;
  speakerRevAtLoad?: number;
} | null>(null);

export function shouldUseAnnotationSourceSpeaker(
  customSpeakerWav: string | null | undefined,
  source: typeof annotationSource.value,
  currentSpeakerRev: number,
  speakerRefId?: string,
): boolean {
  const hasGlobalSpeaker = Boolean(customSpeakerWav || (speakerRefId && speakerRefId !== 'default'));
  return Boolean(
    !hasGlobalSpeaker &&
      source?.speakerWavBase64 &&
      (source.speakerRevAtLoad === undefined || currentSpeakerRev === source.speakerRevAtLoad),
  );
}

export function resolveEffectiveAnnotationSpeakerWav(
  customSpeakerWav: string | null | undefined,
  source: typeof annotationSource.value,
  currentSpeakerRev: number,
  speakerRefId?: string,
): string | undefined {
  if (customSpeakerWav) return customSpeakerWav;
  if (shouldUseAnnotationSourceSpeaker(customSpeakerWav, source, currentSpeakerRev, speakerRefId)) {
    return source?.speakerWavBase64 ?? undefined;
  }
  return undefined;
}

export function collectEditedReferencePhoneIds(clip: Clip, baseline?: Clip): string[] {
  if (!baseline) return [];
  const baselinePhones = new Map(
    baseline.syllable_order.flatMap((id) =>
      (baseline.syllables[id]?.segments ?? []).map((phone) => [phone.id, phone] as const),
    ),
  );
  const edited: string[] = [];
  for (const sid of clip.syllable_order) {
    const syl = clip.syllables[sid];
    if (!syl) continue;
    const poseOverrideIds = new Set(
      (syl.overrides?.poses ?? []).map((p) => p.seg_id ?? syl.segments[p.seg_index]?.id).filter(Boolean),
    );
    for (const phone of syl.segments) {
      if (phone.role === 'rest') continue;
      const orig = baselinePhones.get(phone.id);
      const isNewOrChanged =
        !orig ||
        orig.ipa !== phone.ipa ||
        orig.voiced !== phone.voiced ||
        JSON.stringify(orig.params) !== JSON.stringify(phone.params) ||
        JSON.stringify(orig.stop_timing) !== JSON.stringify(phone.stop_timing) ||
        poseOverrideIds.has(phone.id);
      if (isNewOrChanged) edited.push(phone.id);
    }
  }
  return edited;
}

export function referenceForClip(project: VcProject, clip: Clip, frames: readonly AnnotationTractFrame[]): AnnotationControlReference | undefined {
  const source = annotationSource.value;
  if (source?.projectId !== project.id || source.baseline.id !== clip.id) return;
  if (!frames.length && !source.rows?.length && !source.m33Rows?.length) return;
  return {
    frames,
    m27RowsPa: source.rows,
    m33Rows: source.m33Rows,
    m33F0: source.m33F0,
    m33Voiced: source.m33Voiced,
    sourceClip: source.baseline,
    durationSmp: source.baseline.end_smp - source.baseline.start_smp,
    editedPhoneIds: collectEditedReferencePhoneIds(clip, source.baseline),
  };
}

export function renderSpeakerF0(mode = voiceRenderMode.value): number | undefined {
  return mode === 'neural' ? effectiveSpeakerBaseF0Hz.value : undefined;
}
