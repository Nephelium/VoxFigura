import type { Clip, VcProject, VisualLayerKeyframe } from '@vocalcut/core';
import { readStageGainPoints, type StageGainPoint } from './stage-gain';
import { instruments, type Instrument } from './instrument-voices';
import type { InstrumentRegion } from './arranger-audio';
import { t } from '@/i18n';

export type StageAudioTrack = `a${number}`;
export type StageVisualTrack = 'v0' | 'v1' | 'v2' | 'v3';
export type StageTargetId = StageVisualTrack | StageAudioTrack;
export type VocalSourceKind = 'ipa-synth' | 'audio-reconstruct';
export const isStageAudioTrack = (id: string): id is StageAudioTrack => /^a(?:[1-9]|1[0-2])$/u.test(id);
export const isStageVocalTrack = (id: string): id is StageAudioTrack => isStageAudioTrack(id) && id !== 'a3';
export const isStageVisualTrack = (id: string): id is StageVisualTrack => /^v[0-3]$/u.test(id);
export const isVocalSourceKind = (v: unknown): v is VocalSourceKind => v === 'ipa-synth' || v === 'audio-reconstruct';

export function inferPhraseSourceKind(phrase?: Clip | null, hasReconstructRows = false): VocalSourceKind | undefined {
  if (hasReconstructRows && phrase?.source?.transcription !== 'jianpu-arranger') return 'audio-reconstruct';
  if (phrase?.active_variant === 'inversion' || phrase?.variants?.includes('inversion') || phrase?.variants?.includes('original')) {
    return 'audio-reconstruct';
  }
  if (phrase && (phrase.syllable_order.length > 0 || phrase.source?.transcription === 'jianpu-arranger')) {
    return 'ipa-synth';
  }
  return hasReconstructRows ? 'audio-reconstruct' : undefined;
}

export interface StageAudioTrackSettings {
  id: StageAudioTrack;
  name: string;
  voiceId?: string;
  gain: number;
  muted: boolean;
  solo?: boolean;
  removed?: boolean;
}
export interface SpeechClipMeta {
  title?: string;
  subtitle?: string;
  seal?: string;
  category?: string;
  equalDurationMs?: number;
  consonantFloorPct?: number;
  consonantFloorMs?: number;
}
export interface NleClip {
  id: string;
  track: StageTargetId;
  label: string;
  startSmp: number;
  endSmp: number;
  sourceStartSmp: number;
  assetId?: string;
  phraseId?: string;
  linkedAudioId?: string;
  arranged?: true;
  arrangerOrigin?: { clipId:string; partId:string };
  arrangementVoiceId?: string;
  arrangementInstrument?: { instrument: Instrument; regions?: InstrumentRegion[] };
  visualLane?: number;
  sourceKind?: VocalSourceKind;
  poseFrames?: {u:number,params:number[]}[];
  sourceLength?:number;
  m27RowsPa?: number[][];
  gain?: number;
  gainPoints?: StageGainPoint[];
  muted?: boolean;
  duetVoice?: number;
  duetLayer?: string;
  speechMeta?: SpeechClipMeta;
}
const isTrack = (id: string): id is StageTargetId => isStageVisualTrack(id) || isStageAudioTrack(id);
const isInstrument = (value: unknown): value is Instrument => instruments.some(option => option.value === value);
export const MAX_VISUAL_LANES = 8;

export function stageLayer(project: VcProject, track: StageVisualTrack) {
  const kind = { v0: 'background', v1: 'tract', v2: 'sprite', v3: 'subtitle' }[track];
  const layerId = project.tracks['trk_' + track]?.layer_order?.[0];
  return project.layers[layerId ?? ''] ?? Object.values(project.layers).find(layer => layer.kind === kind);
}

/**
 * Decide initial V3 subtitle layer visibility when receiving audio from another workspace.
 * Preserves user visibility when updating an existing clip or appending to a timeline that
 * already contains vocals/subtitles; hides V3 by default for speech-synthesis transfers on a
 * fresh timeline and ensures V3 is enabled for fresh singing-arrangement transfers.
 */
export function resolveInitialSubtitleVisibility(
  currentVisible: boolean,
  existingSequence: readonly NleClip[],
  options: {
    isUpdateExisting: boolean;
    hideSubtitlesByDefault?: boolean;
    isArrangement?: boolean;
  },
): boolean {
  if (options.isUpdateExisting) return currentVisible;
  const hasVoiceOrSubtitle = existingSequence.some(clip => clip.track === 'v3' || isStageVocalTrack(clip.track));
  if (hasVoiceOrSubtitle) return currentVisible;
  if (options.hideSubtitlesByDefault) return false;
  if (options.isArrangement) return true;
  return currentVisible;
}

export function stageVisualLaneCount(project: VcProject, track: StageVisualTrack) {
  const count = Number(stageLayer(project, track)?.keys?.nle_lanes?.[0]?.frame);
  return Number.isSafeInteger(count) && count >= 1 && count <= MAX_VISUAL_LANES ? count : 1;
}

export function transformKeyForLane(lane = 0): string {
  return lane > 0 ? `transform_lane_${lane}` : 'transform';
}

export function baseTransformKeyForLane(lane = 0): string {
  return lane > 0 ? `base_transform_lane_${lane}` : 'base_transform';
}

export function readVisualLaneHidden(layer: VcProject['layers'][string] | undefined): Set<number> {
  const raw = layer?.keys?.nle_hidden_lanes?.[0]?.frame;
  if (!raw) return new Set();
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return new Set();
    return new Set(parsed.filter((n): n is number => Number.isSafeInteger(n) && n > 0 && n < MAX_VISUAL_LANES));
  } catch {
    return new Set();
  }
}

export function visualLaneHiddenKeys(hidden: Iterable<number>): VisualLayerKeyframe[] {
  const list = [...new Set([...hidden].filter(n => Number.isSafeInteger(n) && n > 0 && n < MAX_VISUAL_LANES))].sort((a, b) => a - b);
  return list.length ? [{ t_smp: 0, frame: JSON.stringify(list) }] : [];
}

export function removeVisualLaneFromProject(
  project: VcProject,
  clips: readonly NleClip[],
  track: StageVisualTrack,
  lane: number,
): { nextClips: NleClip[]; removedCount: number } | null {
  const layer = stageLayer(project, track);
  const count = stageVisualLaneCount(project, track);
  if (!layer || !Number.isSafeInteger(lane) || lane <= 0 || lane >= count) return null;

  let removedCount = 0;
  const nextClips: NleClip[] = [];
  for (const clip of clips) {
    if (clip.track === track) {
      const clipLane = clip.visualLane ?? 0;
      if (clipLane === lane) {
        removedCount++;
        continue;
      }
      if (clipLane > lane) {
        const shifted = clipLane - 1;
        nextClips.push({ ...clip, visualLane: shifted > 0 ? shifted : undefined });
        continue;
      }
    }
    nextClips.push(clip);
  }

  const nextKeys: Record<string, VisualLayerKeyframe[]> = { ...(layer.keys ?? {}) };
  nextKeys.nle_lanes = count - 1 > 1 ? [{ t_smp: 0, frame: String(count - 1) }] : [];
  const hidden = readVisualLaneHidden(layer);
  const remappedHidden: number[] = [];
  for (const h of hidden) {
    if (h === lane) continue;
    remappedHidden.push(h > lane ? h - 1 : h);
  }
  nextKeys.nle_hidden_lanes = visualLaneHiddenKeys(remappedHidden);

  for (let i = lane; i < count; i++) {
    const curT = transformKeyForLane(i);
    const curB = baseTransformKeyForLane(i);
    if (i + 1 < count) {
      const nextT = transformKeyForLane(i + 1);
      const nextB = baseTransformKeyForLane(i + 1);
      if (nextKeys[nextT]) nextKeys[curT] = nextKeys[nextT];
      else delete nextKeys[curT];
      if (nextKeys[nextB]) nextKeys[curB] = nextKeys[nextB];
      else delete nextKeys[curB];
    } else {
      delete nextKeys[curT];
      delete nextKeys[curB];
    }
  }

  layer.keys = nextKeys;
  const bg = stageLayer(project, 'v0');
  if (bg) {
    bg.keys = { ...(bg.keys ?? {}), nle_meta: timelineKeys(nextClips) };
  }
  return { nextClips, removedCount };
}

function defaultTimeline(project: VcProject, clipId: string): NleClip[] {
  const phrase = project.clips[clipId];
  if (!phrase || phrase.end_smp <= phrase.start_smp) return [];
  const sourceKind = inferPhraseSourceKind(phrase);
  const result: NleClip[] = [];
  function add(track: StageTargetId, label: string, assetId?: string) {
    const usesPhrase = track === 'a1' || track === 'v1' || track === 'v3';
    result.push({
      id: 'c_' + track + '_1', track, label, assetId, phraseId: usesPhrase ? clipId : undefined,
      sourceKind: usesPhrase ? sourceKind : undefined,
      startSmp: phrase.start_smp, endSmp: phrase.end_smp, sourceStartSmp: usesPhrase ? phrase.start_smp : 0,
    });
  }
  if (stageLayer(project, 'v3')) add('v3', phrase.source?.lyrics || t('studio.nle.subtitleDefault'));
  const sprite = stageLayer(project, 'v2')?.asset_id;
  if (sprite && project.assets[sprite]) add('v2', project.assets[sprite].path.split('/').pop() || t('studio.nle.imageDefault'), sprite);
  if (stageLayer(project, 'v1')) add('v1', t('studio.nle.tractClipPrefix', { speaker: project.voices[phrase.voice_id ?? '']?.speaker ?? 'VTL' }));
  if (stageLayer(project, 'v0')) add('v0', t('studio.nle.bgMatte'));
  add('a1', t('studio.nle.leadPhonemeSeq'));
  return result;
}

type StoredNleClip = Omit<NleClip, 'startSmp'> & { poseFramesFrom?: string; rowsFrom?: string };

export function timelineKeys(clips: readonly NleClip[]): VisualLayerKeyframe[] {
  const poses = new Map<NonNullable<NleClip['poseFrames']>, string>();
  const rows = new Map<NonNullable<NleClip['m27RowsPa']>, string>();
  return clips.map(({ startSmp, ...clip }) => {
    const entry: StoredNleClip = { ...clip };
    if (clip.poseFrames?.length) {
      const source = poses.get(clip.poseFrames);
      if (source) { entry.poseFramesFrom = source; delete entry.poseFrames; }
      else poses.set(clip.poseFrames, clip.id);
    }
    if (clip.m27RowsPa?.length) {
      const source = rows.get(clip.m27RowsPa);
      if (source) { entry.rowsFrom = source; delete entry.m27RowsPa; }
      else rows.set(clip.m27RowsPa, clip.id);
    }
    return { t_smp: startSmp, frame: JSON.stringify(entry) };
  });
}

export function canRemoveStageAudioTrack(
  project: VcProject,
  id: StageAudioTrack,
  tracks?: readonly StageAudioTrackSettings[],
): boolean {
  if (id === 'a1' || id === 'a3') return false;
  if (project.id.startsWith('duet_') && id === 'a2') return false;
  const list = tracks ?? stageAudioSettings(project);
  const vocalCount = list.filter(t => isStageVocalTrack(t.id)).length;
  return isStageVocalTrack(id) && vocalCount > 1;
}

export function stageAudioSettings(project: VcProject): StageAudioTrackSettings[] {
  const defaults: StageAudioTrackSettings[] = [
    { id: 'a1', name: project.id.startsWith('duet_') ? t('studio.nle.leftVoice') : t('studio.nle.leadVoice'), gain: 1, muted: false },
    { id: 'a2', name: project.id.startsWith('duet_') ? t('studio.nle.rightVoice') : t('studio.nle.voiceNumber', { n: 2 }), gain: 1, muted: false },
    { id: 'a3', name: t('studio.nle.accompaniment'), gain: 1, muted: false },
  ];
  const all = new Map(defaults.map(track => [track.id, track]));
  for (const key of stageLayer(project, 'v0')?.keys?.nle_audio_tracks ?? []) {
    try {
      const row = JSON.parse(key.frame ?? '') as StageAudioTrackSettings;
      if (!row || !isStageAudioTrack(row.id)) continue;
      if (row.removed === true && row.id !== 'a1' && row.id !== 'a3' && !(project.id.startsWith('duet_') && row.id === 'a2')) {
        all.delete(row.id);
        continue;
      }
      if (typeof row.name === 'string' && row.name.trim() && row.name.length <= 60 &&
          Number.isFinite(row.gain) && row.gain >= 0 && row.gain <= 2 && typeof row.muted === 'boolean') {
        all.set(row.id, {
          ...row,
          solo: Boolean(row.solo),
          removed: undefined,
          voiceId: row.voiceId && Object.hasOwn(project.voices, row.voiceId) ? row.voiceId : undefined,
        });
      }
    } catch { /* Ignore unreadable track settings in earlier project files. */ }
  }
  return [...all.values()].sort((a, b) => a.id === 'a3' ? 1 : b.id === 'a3' ? -1 : Number(a.id.slice(1)) - Number(b.id.slice(1)));
}

export function stageAudioTrackKeys(
  tracks: readonly StageAudioTrackSettings[],
  removedIds: readonly StageAudioTrack[] = [],
): VisualLayerKeyframe[] {
  const activeSet = new Set(tracks.map(t => t.id));
  const tombstones: StageAudioTrackSettings[] = removedIds
    .filter(id => !activeSet.has(id) && id === 'a2')
    .map(id => ({ id, name: t('studio.nle.voiceNumber', { n: 2 }), gain: 1, muted: false, removed: true }));
  return [...tracks, ...tombstones].map(track => ({ t_smp: 0, frame: JSON.stringify(track) }));
}

export function mixStageTrackSettings(project: VcProject, clips: readonly NleClip[]): NleClip[] {
  const settingsList = stageAudioSettings(project);
  const anySolo = settingsList.some(track => track.solo);
  const tracks = new Map(settingsList.map(track => [track.id, track]));
  return clips.map(clip => {
    if (!isStageAudioTrack(clip.track)) return clip;
    const track = tracks.get(clip.track);
    if (!track) return anySolo ? { ...clip, muted: true } : clip;
    const effectiveTrackMuted = track.muted || (anySolo && !track.solo);
    return { ...clip, gain: (clip.gain ?? 1) * track.gain, muted: Boolean(clip.muted || effectiveTrackMuted) };
  });
}

const IMPLICIT_DEFAULT_VOICE_CLIP_IDS = new Set(['c_a1_1', 'c_v1_1', 'c_v3_1']);

export function hasSavedTimeline(project: VcProject): boolean {
  return Array.isArray(stageLayer(project, 'v0')?.keys?.nle_meta);
}

/**
 * Prepare the base Studio timeline before receiving transferred audio from another workspace.
 * When Studio has never saved an explicit `nle_meta` timeline yet, `readTimeline()` synthesizes
 * implicit placeholder clips (`c_a1_1`, `c_v1_1`, `c_v3_1`) mirroring the active research clip.
 * Replacing those implicit placeholders on first transfer prevents duplicate `V1` vocal tracts,
 * spurious `V1 2` / `V3 2` sub-lanes, and broken default subtitle auto-hide.
 */
export function prepareTransferBaseTimeline(
  project: VcProject,
  clipId: string,
  options: { isUpdateExisting?: boolean; clipLengthSmp?: number } = {},
): { sequence: NleClip[]; replacedImplicitDefault: boolean } {
  const full = readTimeline(project, clipId);
  if (options.isUpdateExisting || hasSavedTimeline(project)) {
    return { sequence: full, replacedImplicitDefault: false };
  }
  const stripped = full
    .filter(clip => !IMPLICIT_DEFAULT_VOICE_CLIP_IDS.has(clip.id))
    .map(clip => {
      if (clip.id === 'c_v0_1' && options.clipLengthSmp && options.clipLengthSmp > 0) {
        return { ...clip, startSmp: 0, endSmp: Math.max(clip.endSmp, options.clipLengthSmp) };
      }
      return clip;
    });
  return { sequence: stripped, replacedImplicitDefault: true };
}

/**
 * Choose a vocal track for a transferred clip. Prefers an explicitly requested track if valid,
 * otherwise picks the first vocal track (`a1`, `a2`, `a4`, ...) without an overlap in
 * `[startSmp, startSmp + lengthSmp)`.
 */
export function pickTransferVocalTrack(
  availableTracks: readonly StageAudioTrackSettings[],
  sequence: readonly NleClip[],
  startSmp: number,
  lengthSmp: number,
  preferredTrack?: StageAudioTrack,
): StageAudioTrack {
  if (preferredTrack && availableTracks.some(row => row.id === preferredTrack)) {
    return preferredTrack;
  }
  const vocalTracks = availableTracks.filter(row => isStageVocalTrack(row.id));
  const endSmp = startSmp + Math.max(1, lengthSmp);
  const freeTrack = vocalTracks.find(
    row => !sequence.some(clip => clip.track === row.id && clip.startSmp < endSmp && clip.endSmp > startSmp),
  );
  if (freeTrack) return freeTrack.id;
  return vocalTracks.find(row => row.id === 'a2')?.id ?? vocalTracks[0]?.id ?? 'a1';
}

export function computeNleCanvasWidth(totalSec: number, pxPerSec: number, viewportWidth: number): number {
  const contentWidth = Math.round(Math.max(0, totalSec) * Math.max(1, pxPerSec)) + 32;
  const minViewportWidth = Math.max(200, Number.isFinite(viewportWidth) ? Math.round(viewportWidth) : 200);
  return Math.max(minViewportWidth, contentWidth);
}

export function readTimeline(project: VcProject, clipId: string): NleClip[] {
  const defaults = defaultTimeline(project, clipId);
  const saved = stageLayer(project, 'v0')?.keys?.nle_meta;
  if (!Array.isArray(saved)) return defaults;
  const poses = new Map<string, NonNullable<NleClip['poseFrames']>>();
  const rows = new Map<string, NonNullable<NleClip['m27RowsPa']>>();
  const result = saved.flatMap(({ frame, t_smp }) => {
    if (!frame || !Number.isSafeInteger(t_smp) || t_smp! < 0) return [];
    let data: StoredNleClip;
    try {
      data = JSON.parse(frame);
    } catch {
      // Previous projects only recorded id:track:end and had no source offset.
      const [id, track, end] = frame.split(':');
      if (!isTrack(track)) return [];
      const original = defaults.find(c => c.id === id);
      data = { id, track, label: original?.label ?? track.toUpperCase(), endSmp: Number(end), sourceStartSmp: 0, assetId: original?.assetId };
    }
    if (!data || typeof data.id !== 'string' || !isTrack(data.track) || typeof data.label !== 'string' ||
        !Number.isSafeInteger(data.endSmp) || data.endSmp <= t_smp! ||
        !Number.isSafeInteger(data.sourceStartSmp) || data.sourceStartSmp < 0) return [];
    const { poseFramesFrom, rowsFrom, ...clip } = data;
    if (Array.isArray(clip.poseFrames)) poses.set(clip.id, clip.poseFrames);
    if (Array.isArray(clip.m27RowsPa)) rows.set(clip.id, clip.m27RowsPa);
    return [{
      clip: {
        ...clip,
        sourceKind: isVocalSourceKind(data.sourceKind) ? data.sourceKind : undefined,
        visualLane: isStageVisualTrack(data.track) && Number.isSafeInteger(data.visualLane) &&
          data.visualLane! > 0 && data.visualLane! < MAX_VISUAL_LANES ? data.visualLane : undefined,
        arrangementInstrument: isInstrument(data.arrangementInstrument?.instrument) ? {
          instrument: data.arrangementInstrument.instrument,
          regions: Array.isArray(data.arrangementInstrument.regions) ? data.arrangementInstrument.regions.filter(region =>
            region && isInstrument(region.instrument) && Number.isSafeInteger(region.startSmp) &&
            Number.isSafeInteger(region.endSmp) && region.startSmp >= 0 && region.endSmp > region.startSmp) : undefined,
        } : undefined,
        gain: typeof data.gain === 'number' && Number.isFinite(data.gain) && data.gain >= 0 ? data.gain : undefined,
        gainPoints: isStageAudioTrack(data.track) ? readStageGainPoints(data.gainPoints) : undefined,
        speechMeta: data.speechMeta && typeof data.speechMeta === 'object' ? {
          title: typeof data.speechMeta.title === 'string' ? data.speechMeta.title.slice(0, 24) : undefined,
          subtitle: typeof data.speechMeta.subtitle === 'string' ? data.speechMeta.subtitle.slice(0, 60) : undefined,
          seal: typeof data.speechMeta.seal === 'string' ? data.speechMeta.seal.slice(0, 20) : undefined,
          category: typeof data.speechMeta.category === 'string' ? data.speechMeta.category.slice(0, 24) : undefined,
          equalDurationMs: typeof data.speechMeta.equalDurationMs === 'number' && Number.isFinite(data.speechMeta.equalDurationMs) ? data.speechMeta.equalDurationMs : undefined,
          consonantFloorPct: typeof data.speechMeta.consonantFloorPct === 'number' && Number.isFinite(data.speechMeta.consonantFloorPct) ? data.speechMeta.consonantFloorPct : undefined,
          consonantFloorMs: typeof data.speechMeta.consonantFloorMs === 'number' && Number.isFinite(data.speechMeta.consonantFloorMs) ? data.speechMeta.consonantFloorMs : undefined,
        } : undefined,
        startSmp: t_smp!,
      },
      poseFramesFrom, rowsFrom,
    }];
  });
  return result.map(({ clip, poseFramesFrom, rowsFrom }) => {
    if (poseFramesFrom && poses.has(poseFramesFrom)) clip.poseFrames = poses.get(poseFramesFrom);
    if (rowsFrom && rows.has(rowsFrom)) clip.m27RowsPa = rows.get(rowsFrom);
    return clip;
  });
}
