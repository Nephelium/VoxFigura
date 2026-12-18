import { ref, shallowRef } from 'vue';
import type { StageAudioTrack } from '@/components/studio/nle-timeline';
import type { Instrument } from '@/components/studio/instrument-voices';
import type { InstrumentRegion } from '@/components/studio/arranger-audio';
import { SAMPLE_RATE_HZ, type Clip, type F0PinSegment, type PhonationAnchor, type TextGridDocument } from '@vocalcut/core';
import type { DialectLexiconEntry, SavedDialect } from './dialect-user-library';
import type { LexiconLang, UserLexiconEntry } from './user-lexicon';
import type { ManagedDictionaryKind } from './dictionary-registry';
import { useWorkbenchStore } from '@/stores/workbench';

export const arrangerReturn = ref<{clipId:string;partId:string}|null>(null);
export const arrangerSource = ref<string | null>(null);

export interface AnnotationPitch {
  opened?: boolean;
  projectId: string;
  clipId: string;
  startSmp: number;
  endSmp: number;
  points: { t_smp: number; f0_hz: number }[];
}

export const pendingPianoPitch = shallowRef<AnnotationPitch | null>(null);
export const arrangerStageTarget = ref<StageAudioTrack | null>(null);
export const arrangerStageOrigin = ref<WorkspaceAudio['stageOrigin'] | null>(null);

export interface PendingSynthesisHandoff {
  text: string;
  autoCompile?: boolean;
  label?: string;
}

export const pendingSynthesisText = shallowRef<PendingSynthesisHandoff | null>(null);

export function sendTextToSynthesis(handoff: PendingSynthesisHandoff): void {
  pendingSynthesisText.value = { ...handoff };
  const store = useWorkbenchStore();
  store.researchTab.value = 'main';
  store.setWorkspace('research');
}

export interface AuditionTimingHandoff {
  speed: number;
  citationSyllableMs: number;
  citationGapMs: number;
  flowSyllableMs: number;
}

export interface DictionaryEntryEditTarget {
  sourceId: string;
  sourceName: string;
  sourceKind: ManagedDictionaryKind;
  rowId: string;
  word: string;
  ipa: string;
  tone?: string;
  note?: string;
  language?: LexiconLang;
  standard?: string;
  syllableIndex?: number;
  syllableCount?: number;
  dialectProfile?: SavedDialect;
  entry?: UserLexiconEntry;
  dialectEntry?: DialectLexiconEntry;
  auditionTiming?: AuditionTimingHandoff;
  appliedRateScale?: number;
}

export const pendingDictionaryEntryHandoff = shallowRef<DictionaryEntryEditTarget | null>(null);
export const activeDictionaryEntryTarget = shallowRef<DictionaryEntryEditTarget | null>(null);

export function sendDictionaryEntryToSynthesis(target: DictionaryEntryEditTarget): void {
  const cloned: DictionaryEntryEditTarget = {
    ...target,
    dialectProfile: target.dialectProfile ? JSON.parse(JSON.stringify(target.dialectProfile)) : undefined,
    entry: target.entry ? JSON.parse(JSON.stringify(target.entry)) : undefined,
    dialectEntry: target.dialectEntry ? JSON.parse(JSON.stringify(target.dialectEntry)) : undefined,
  };
  pendingDictionaryEntryHandoff.value = cloned;
  activeDictionaryEntryTarget.value = cloned;
  const store = useWorkbenchStore();
  store.researchTab.value = 'main';
  store.setWorkspace('research');
}

export function openPronunciationDictionaryManager(dictionaryId?: string): void {
  if (dictionaryId) {
    try {
      localStorage.setItem('vocalcut.pronunciation.active', dictionaryId);
    } catch {
      // Ignore storage failures when switching workspace tab.
    }
  }
  const store = useWorkbenchStore();
  store.researchTab.value = 'dialect';
  store.setWorkspace('research');
}

export type AudioDestination =
  | 'studio'
  | 'arranger'
  | 'annotation'
  | 'continuumA'
  | 'continuumB'
  | 'm27Align'
  | 'mixer'
  | 'mixerA'
  | 'mixerB';

export interface WorkspaceAudio {
  file: File;
  renderedAudio?: AudioBuffer;
  stems?: {sourceClipId:string;partId:string;file:File;audio:AudioBuffer;label:string;clip?:Clip;frames?:{u:number;params:number[]}[];sourceKind?:'ipa-synth'|'audio-reconstruct'}[];
  arrangement?: {
    origin?: {clipId:string;partId:string};
    instrument: Instrument;
    regions?: InstrumentRegion[];
    accompaniment?: { file: File; audio: AudioBuffer; label: string };
  };
  analysisFile?: File;
  rawSourceFile?: File;
  reconstructedFile?: File;
  clip?: Clip;
  f0Pins?: F0PinSegment[];
  phonationAnchors?: PhonationAnchor[];
  textGrid?: TextGridDocument;
  annotationFocusSmp?: number;
  alignmentText?: string;
  m27RowsPa?: number[][];
  m33Rows?: number[][];
  m33F0?: number[];
  m33Voiced?: number[];
  label?: string;
  frames?: { u: number; params: number[] }[];
  speakerWavBase64?: string;
  stageAudioTrack?: StageAudioTrack;
  stageAutoplay?: boolean;
  hideSubtitlesByDefault?: boolean;
  sourceKind?: 'ipa-synth' | 'audio-reconstruct';
  stageOrigin?: { projectId: string; clipId: string; referenceClipId?: string; referenceVoiceId?: string };
  speechMeta?: {
    title?: string;
    subtitle?: string;
    seal?: string;
    category?: string;
    equalDurationMs?: number;
    consonantFloorPct?: number;
    consonantFloorMs?: number;
  };
}

const pending = new Map<AudioDestination, WorkspaceAudio>();
export const workspaceTransferVersion = ref(0);

export function sendWorkspaceAudio(target: AudioDestination, data: WorkspaceAudio) {
  pending.set(target, {
    ...data,
    clip: data.clip ? JSON.parse(JSON.stringify(data.clip)) : undefined,
    f0Pins: data.f0Pins ? JSON.parse(JSON.stringify(data.f0Pins)) : undefined,
    phonationAnchors: data.phonationAnchors ? JSON.parse(JSON.stringify(data.phonationAnchors)) : undefined,
  });
  workspaceTransferVersion.value++;
  const store = useWorkbenchStore();
  if (target === 'studio') {
    store.studioTab.value = 'stage';
    store.setWorkspace('studio');
  } else if (target === 'arranger') {
    store.studioTab.value = 'arranger';
    store.setWorkspace('studio');
  } else if (target === 'm27Align') {
    store.researchTab.value = 'm27';
    store.setWorkspace('research');
  } else if (target === 'mixer' || target === 'mixerA' || target === 'mixerB') {
    store.researchTab.value = 'mixer';
    store.setWorkspace('research');
  } else {
    store.researchTab.value = target === 'annotation' ? 'main' : 'continuum';
    store.setWorkspace('research');
  }
}

export function takeWorkspaceAudio(target: AudioDestination) {
  const data = pending.get(target) ?? null;
  pending.delete(target);
  return data;
}

export function buildClipTextGridForHandoff(clip: Clip, durationSmp: number): TextGridDocument | undefined {
  if (!clip.syllable_order.length) return undefined;
  const clipStart = clip.start_smp ?? 0;
  const xmax = Math.max(0.02, Math.max(durationSmp, clip.end_smp - clipStart) / SAMPLE_RATE_HZ);
  const toSec = (smp: number) => Math.max(0, Math.min(xmax, (smp - clipStart) / SAMPLE_RATE_HZ));
  const buildIntervals = (spans: Array<{ xmin: number; xmax: number; text: string }>) => {
    const out: Array<{ xmin: number; xmax: number; text: string }> = [];
    let cursor = 0;
    for (const sp of spans) {
      const a = Math.max(cursor, sp.xmin);
      const b = Math.max(a, sp.xmax);
      if (a > cursor + 1e-5) out.push({ xmin: cursor, xmax: a, text: '' });
      if (b > a + 1e-5) {
        out.push({ xmin: a, xmax: b, text: sp.text });
        cursor = b;
      }
    }
    if (xmax > cursor + 1e-5) out.push({ xmin: cursor, xmax, text: '' });
    return out;
  };
  const sylSpans: Array<{ xmin: number; xmax: number; text: string }> = [];
  const phoneSpans: Array<{ xmin: number; xmax: number; text: string }> = [];
  for (const sid of clip.syllable_order) {
    const syl = clip.syllables[sid];
    if (!syl) continue;
    sylSpans.push({ xmin: toSec(syl.start_smp), xmax: toSec(syl.end_smp), text: syl.text || syl.ipa.join('') });
    for (const seg of syl.segments) {
      phoneSpans.push({ xmin: toSec(seg.start_smp), xmax: toSec(seg.end_smp), text: seg.ipa === 'sil' ? '' : seg.ipa });
    }
  }
  return {
    xmin: 0,
    xmax,
    tiers: [
      { kind: 'IntervalTier', name: 'syllables', xmin: 0, xmax, intervals: buildIntervals(sylSpans) },
      { kind: 'IntervalTier', name: 'phones', xmin: 0, xmax, intervals: buildIntervals(phoneSpans) },
    ],
  };
}

const TRANSFER_IS_LITTLE_ENDIAN = new Uint16Array(new Uint8Array([1, 0]).buffer)[0] === 1;

function writeWavHeader(view: DataView, channels: number, sampleRate: number, dataBytes: number): void {
  const text = (offset: number, word: string) => {
    for (let i = 0; i < word.length; i++) view.setUint8(offset + i, word.charCodeAt(i));
  };
  text(0, 'RIFF');
  view.setUint32(4, 36 + dataBytes, true);
  text(8, 'WAVE');
  text(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, channels, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * channels * 2, true);
  view.setUint16(32, channels * 2, true);
  view.setUint16(34, 16, true);
  text(36, 'data');
  view.setUint32(40, dataBytes, true);
}

function encodeWavSlice(
  view: DataView,
  pcm: Int16Array | null,
  channelData: readonly Float32Array[],
  startFrame: number,
  endFrame: number,
): void {
  const channels = channelData.length;
  if (pcm) {
    if (channels === 1) {
      const ch0 = channelData[0];
      for (let i = startFrame; i < endFrame; i++) {
        const v = ch0[i];
        pcm[i] = v <= -1 ? -32768 : v >= 1 ? 32767 : Math.round(v * (v < 0 ? 32768 : 32767));
      }
      return;
    }
    if (channels === 2) {
      const ch0 = channelData[0];
      const ch1 = channelData[1];
      for (let i = startFrame, o = startFrame * 2; i < endFrame; i++, o += 2) {
        const v0 = ch0[i];
        const v1 = ch1[i];
        pcm[o] = v0 <= -1 ? -32768 : v0 >= 1 ? 32767 : Math.round(v0 * (v0 < 0 ? 32768 : 32767));
        pcm[o + 1] = v1 <= -1 ? -32768 : v1 >= 1 ? 32767 : Math.round(v1 * (v1 < 0 ? 32768 : 32767));
      }
      return;
    }
    let o = startFrame * channels;
    for (let i = startFrame; i < endFrame; i++) {
      for (let ch = 0; ch < channels; ch++) {
        const v = channelData[ch][i];
        pcm[o++] = v <= -1 ? -32768 : v >= 1 ? 32767 : Math.round(v * (v < 0 ? 32768 : 32767));
      }
    }
    return;
  }
  for (let i = startFrame; i < endFrame; i++) {
    for (let ch = 0; ch < channels; ch++) {
      const v = Math.max(-1, Math.min(1, channelData[ch][i]));
      view.setInt16(44 + (i * channels + ch) * 2, Math.round(v * (v < 0 ? 32768 : 32767)), true);
    }
  }
}

export function audioBufferFile(buffer: AudioBuffer, name: string): File {
  const channels = buffer.numberOfChannels;
  const frames = buffer.length;
  const dataBytes = frames * channels * 2;
  const data = new ArrayBuffer(44 + dataBytes);
  const view = new DataView(data);
  writeWavHeader(view, channels, buffer.sampleRate, dataBytes);
  const channelData = Array.from({ length: channels }, (_, ch) => buffer.getChannelData(ch));
  const pcm = TRANSFER_IS_LITTLE_ENDIAN ? new Int16Array(data, 44, frames * channels) : null;
  encodeWavSlice(view, pcm, channelData, 0, frames);
  return new File([data], name.replace(/\.wav$/i, '') + '.wav', { type: 'audio/wav' });
}

/** Non-blocking chunked WAV encoder for multi-track long-song stage transfers with progress & abort support. */
export async function audioBufferFileAsync(
  buffer: AudioBuffer,
  name: string,
  signal?: AbortSignal,
  onProgress?: (fraction: number) => void,
): Promise<File> {
  signal?.throwIfAborted();
  const channels = buffer.numberOfChannels;
  const frames = buffer.length;
  const dataBytes = frames * channels * 2;
  const data = new ArrayBuffer(44 + dataBytes);
  const view = new DataView(data);
  writeWavHeader(view, channels, buffer.sampleRate, dataBytes);
  const channelData = Array.from({ length: channels }, (_, ch) => buffer.getChannelData(ch));
  const pcm = TRANSFER_IS_LITTLE_ENDIAN ? new Int16Array(data, 44, frames * channels) : null;
  const chunkFrames = 524_288;
  let lastYield = typeof performance !== 'undefined' ? performance.now() : 0;
  for (let start = 0; start < frames; start += chunkFrames) {
    signal?.throwIfAborted();
    const end = Math.min(frames, start + chunkFrames);
    encodeWavSlice(view, pcm, channelData, start, end);
    onProgress?.(frames > 0 ? end / frames : 1);
    const now = typeof performance !== 'undefined' ? performance.now() : 0;
    if (end < frames && now - lastYield >= 14) {
      await new Promise<void>((resolve) => setTimeout(resolve, 0));
      lastYield = typeof performance !== 'undefined' ? performance.now() : 0;
    }
  }
  onProgress?.(1);
  return new File([data], name.replace(/\.wav$/i, '') + '.wav', { type: 'audio/wav' });
}

/** Parse RIFF/WAVE chunks robustly (skipping JUNK/LIST/fact/odd padding) and return duration in 48 kHz samples. */
export function parseWavDataDurationSmp(bytes: Uint8Array, fallbackRateHz = 16000): number {
  if (bytes.byteLength < 12) return 0;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const tag = (offset: number) => String.fromCharCode(
    bytes[offset], bytes[offset + 1], bytes[offset + 2], bytes[offset + 3],
  );
  if (tag(0) !== 'RIFF' || tag(8) !== 'WAVE') return 0;
  let channels = 1;
  let sampleRate = fallbackRateHz;
  let bitsPerSample = 16;
  let blockAlign = 2;
  let dataBytes = 0;
  let offset = 12;
  while (offset + 8 <= bytes.byteLength) {
    const id = tag(offset);
    const size = view.getUint32(offset + 4, true);
    const body = offset + 8;
    if (body > bytes.byteLength) break;
    const avail = Math.min(size, bytes.byteLength - body);
    if (id === 'fmt ' && avail >= 16) {
      channels = Math.max(1, view.getUint16(body + 2, true));
      sampleRate = Math.max(1, view.getUint32(body + 4, true));
      blockAlign = Math.max(1, view.getUint16(body + 12, true));
      bitsPerSample = Math.max(8, view.getUint16(body + 14, true));
    } else if (id === 'data') {
      dataBytes = avail;
      break;
    }
    const step = 8 + ((size + 1) & ~1);
    if (step <= 8) break;
    offset += step;
  }
  if (!dataBytes) return 0;
  const frameBytes = Math.max(blockAlign, channels * Math.ceil(bitsPerSample / 8));
  const rate = sampleRate || fallbackRateHz;
  return Math.round((dataBytes / frameBytes) * 48000 / rate);
}
