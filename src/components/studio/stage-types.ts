import { msToSamples } from '@vocalcut/core';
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
  { id: 'v3', name: 'V3 歌词字幕', tag: '字幕', colorVar: 'var(--warning)', tip: '控制上方视频画布顶层的逐字歌词与 [IPA] 字幕渲染' },
  { id: 'v2', name: 'V2 角色形象', tag: '形象', colorVar: 'var(--violet)', tip: '控制上方视频画布的角色立绘与图像图层' },
  { id: 'v1', name: 'V1 声道动画', tag: '解剖', colorVar: 'var(--teal)', tip: '控制上方视频画布的 2D/3D 声道解剖运动渲染' },
  { id: 'v0', name: 'V0 背景', tag: '背景', colorVar: 'var(--accent)', tip: '控制上方视频画布最底层的背景视频或背景底色' },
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
  { id: 'auto', label: '自动适配舞台', textColor: '#eef2ff', highlightColor: '#79aaff', strokeEnabled: false, strokeColor: '#0b1020', customColors: false },
  { id: 'cinema-white', label: '影院白字描边', textColor: '#f8fafc', highlightColor: '#5eead4', strokeEnabled: true, strokeColor: '#090d16', customColors: true },
  { id: 'warm-gold', label: '暖金高亮', textColor: '#fffbeb', highlightColor: '#fbbf24', strokeEnabled: true, strokeColor: '#1c1208', customColors: true },
  { id: 'ink-paper', label: '深墨浅底', textColor: '#1e293b', highlightColor: '#2563eb', strokeEnabled: false, strokeColor: '#ffffff', customColors: true },
];
