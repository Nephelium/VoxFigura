import { msToSamples } from '@vocalcut/core';
import { t } from '@/i18n';
import type { EasingName } from './stage-motion';
import type { StageVisualTrack, VocalSourceKind } from './nle-timeline';

export type StudioAssetKind = 'jianpu' | 'audio' | 'sprite' | 'video';

export interface StudioAssetItem {
  id: string;
  name: string;
  kind: StudioAssetKind;
  detail: string;
  url?: string;
  content?: string;
  durationSmp?: number;
  sourceKind?: VocalSourceKind;
}

export type KeyframedTrackId = 'v1' | 'v2' | 'v3';

export interface ActorTransform {
  x: number; // % of stage width
  y: number; // % of stage height
  scale: number;
  opacity: number;
  visible: boolean;
}

export interface TransformKeyframe {
  t_smp: number;
  x: number;
  y: number;
  scale: number;
  opacity: number;
  ease?: EasingName;
}

export type ResizeCorner = 'nw' | 'ne' | 'sw' | 'se';
export const RESIZE_CORNERS: readonly ResizeCorner[] = ['nw', 'ne', 'sw', 'se'];

export const KEYFRAME_SNAP_SMP = msToSamples(45);
export const TRACK_HDR_W = 206;
export const ZOOM_MIN = 0.02;
export const ZOOM_MAX = 16;
export const ZOOM_RATIO = ZOOM_MAX / ZOOM_MIN;

export const VISUAL_TRACKS: ReadonlyArray<{
  id: StageVisualTrack;
  name: string;
  tag: string;
  colorVar: string;
  tip: string;
}> = [
  { id: 'v3', get name() { return t('studio.track.v3.name'); }, get tag() { return t('studio.track.v3.tag'); }, colorVar: 'var(--warning)', get tip() { return t('studio.track.v3.tip'); } },
  { id: 'v2', get name() { return t('studio.track.v2.name'); }, get tag() { return t('studio.track.v2.tag'); }, colorVar: 'var(--violet)', get tip() { return t('studio.track.v2.tip'); } },
  { id: 'v1', get name() { return t('studio.track.v1.name'); }, get tag() { return t('studio.track.v1.tag'); }, colorVar: 'var(--teal)', get tip() { return t('studio.track.v1.tip'); } },
  { id: 'v0', get name() { return t('studio.track.v0.name'); }, get tag() { return t('studio.track.v0.tag'); }, colorVar: 'var(--accent)', get tip() { return t('studio.track.v0.tip'); } },
];

export interface SubtitleColorPreset {
  id: string;
  label: string;
  textColor: string;
  highlightColor: string;
  strokeEnabled: boolean;
  strokeColor: string;
  customColors: boolean;
}

export const SUBTITLE_COLOR_PRESETS: ReadonlyArray<SubtitleColorPreset> = [
  { id: 'auto', get label() { return t('studio.subPreset.auto'); }, textColor: '#eef2ff', highlightColor: '#79aaff', strokeEnabled: false, strokeColor: '#0b1020', customColors: false },
  { id: 'cinema-white', get label() { return t('studio.subPreset.cinemaWhite'); }, textColor: '#f8fafc', highlightColor: '#5eead4', strokeEnabled: true, strokeColor: '#090d16', customColors: true },
  { id: 'warm-gold', get label() { return t('studio.subPreset.warmGold'); }, textColor: '#fffbeb', highlightColor: '#fbbf24', strokeEnabled: true, strokeColor: '#1c1208', customColors: true },
  { id: 'ink-paper', get label() { return t('studio.subPreset.inkPaper'); }, textColor: '#1e293b', highlightColor: '#2563eb', strokeEnabled: false, strokeColor: '#ffffff', customColors: true },
];
