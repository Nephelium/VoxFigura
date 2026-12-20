import type { Clip } from '@vocalcut/core';

export type WavExportReadiness = 'ready' | 'synthesize' | 'unavailable';

export function hasSynthesizableClipSegments(clip: Clip | null | undefined): boolean {
  if (!clip || clip.end_smp <= clip.start_smp) return false;
  return clip.syllable_order.some((id) => (clip.syllables[id]?.segments?.length ?? 0) > 0);
}

export function resolveExportAudioBuffer(options: {
  arrangementAudio?: AudioBuffer | null;
  hasArrangement: boolean;
  researchTab: string;
  lastAudioBuffer: AudioBuffer | null;
  annotationAudioBuffer: AudioBuffer | null;
  m27DecodedBuffer: AudioBuffer | null;
}): AudioBuffer | null {
  if (options.hasArrangement) return options.arrangementAudio ?? null;
  if (options.researchTab === 'm27') {
    return options.m27DecodedBuffer ?? options.lastAudioBuffer ?? options.annotationAudioBuffer;
  }
  return options.lastAudioBuffer ?? options.annotationAudioBuffer;
}

export function resolveWavExportReadiness(options: {
  audioBuffer: AudioBuffer | null;
  isResearch: boolean;
  hasArrangement: boolean;
  clip: Clip | null | undefined;
}): WavExportReadiness {
  if (options.audioBuffer) return 'ready';
  if (options.isResearch && !options.hasArrangement && hasSynthesizableClipSegments(options.clip)) {
    return 'synthesize';
  }
  return 'unavailable';
}
