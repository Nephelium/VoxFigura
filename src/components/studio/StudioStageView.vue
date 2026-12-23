<script setup lang="ts">
import AudioFormatExport from "./AudioFormatExport.vue";
import ModuleGuideButton from '@/components/guide/ModuleGuideButton.vue';
import { STUDIO_AUDIO_ONLY_EXTENSIONS, decodeAudioBlob } from '@/data/audio-decode';
import { fetchOnboardingAudioFile, ONBOARDING_AUDIO_SLOTS } from '@/data/onboarding-samples';
import { computed, nextTick, onActivated, onBeforeUnmount, onDeactivated, onMounted, ref, shallowRef, watch } from 'vue';
import {
  F0_UI_SLIDER_HZ,
  PHONATION_M27_ANCHORS,
  PRESSURE_LIMIT_PA,
  SAMPLE_RATE_HZ,
  interpolateGlottis10D,
  msToSamples,
  retime,
  samplesToMs,
  validateGlottisM27,
  type AssetRef,
  type Clip,
  type SubtitleStyleConfig,
  type SubtitleJitterConfig,
  type SubtitleAngleJitterConfig,
  type SubtitleColorJitterConfig,
  type VcProject,
  type PhonationAnchor,
  type SegmentAnchor,
  type Syllable,
  type TractParamName,
} from '@vocalcut/core';
import {
  defaultTractParams,
  tractArray19ToRecord,
  tractRecordToArray19,
  useWorkbenchStore,
  type WorkbenchCommand,
} from '@/stores/workbench';
import {
  DEFAULT_TRACT_EXTRAS,
  cloneTractExtras,
  preloadPtbIpaPresets,
  ptbPresetsVersion,
  type TractPoseExtras,
} from '@/data/ptb-ipa-presets';
import { getCurrentPageScale } from '@/styles/skin-registry';
import { interpolateTrackFrame, withImportedTractFrames } from '@/components/research/annotation-edit';
import { writeRecordedVoqs } from '@/components/research/voqs-actions';
import { voqsAnchorPatch, type VoqsProfile, type VoqsTake } from '@/data/voqs-library';
import VoqsAnchorPicker from '@/components/research/VoqsAnchorPicker.vue';
import {
  readTimeline, timelineKeys, stageLayer, stageAudioSettings, stageAudioTrackKeys, mixStageTrackSettings,
  canRemoveStageAudioTrack, inferPhraseSourceKind, isStageAudioTrack, isStageVisualTrack, isStageVocalTrack,
  resolveInitialSubtitleVisibility, stageVisualLaneCount, MAX_VISUAL_LANES,
  transformKeyForLane, baseTransformKeyForLane, readVisualLaneHidden, visualLaneHiddenKeys, removeVisualLaneFromProject,
  prepareTransferBaseTimeline, pickTransferVocalTrack, computeNleCanvasWidth,
  type StageAudioTrack, type StageAudioTrackSettings, type StageTargetId, type StageVisualTrack, type NleClip, type VocalSourceKind,
} from './nle-timeline';
import {
  takeWorkspaceAudio, sendWorkspaceAudio, workspaceTransferVersion,
  pendingPianoPitch, arrangerReturn, arrangerSource, arrangerStageOrigin, arrangerStageTarget, audioBufferFile,
  type WorkspaceAudio,
} from '@/data/workspace-transfer';
import {
  detectMoveCollision, findMagneticSnap, placementCollision, sameTimelineLane, splitTimelineClips, textSplitSamples, timelineGap,
} from './nle-edit';
import { companionGroupRootId, companionOf, companionPeersOf, copyStageAudio, cropStageFrames, cropStagePhrase, placeVisualCompanionsInProject, voiceCompanionClips } from './stage-voice-clips';
import { openStageDirectory, STAGE_DIRECTORY_DRAG_TYPE, stageFolderFromFiles, supportsStageDirectoryPicker, type StageDirectoryFile, type StageDirectoryFolder } from './stage-directory';
import { readTextGridFile, clipFromTextGrid } from '@/data/textgrid-alignment';
import { denoiseFile } from '@/data/denoise';
import { holdSessionMedia, importMedia, mediaUrl, pruneSessionMedia, studioAudioContext, sessionMedia, type SessionMediaHold } from './studio-media';
import {
  baseLayerTransform, DEFAULT_SUBTITLE_CAPTION_FX, DEFAULT_TRANSFORMS, drawScene,
  hasLaneTransformOverride, readSubtitleCaptionFx, releaseStageVideoCache, subtitleCaptionFxKeys, visualLimit,
  type StageCaptionFxConfig,
} from './stage-scene';
import {
  EASING_OPTIONS,
  encodeKeyframeEasing,
  parseKeyframeEasing,
  resolveEasing,
  type EasingName,
} from './stage-motion';
import {
  CAMERA_PRESET_OPTIONS,
  DEFAULT_STAGE_CINEMA,
  OUTRO_PRESET_OPTIONS,
  RHYTHM_FX_OPTIONS,
  ROLL_KEY_LABEL_OPTIONS,
  STAGE_LOOK_OPTIONS,
  readStageCinemaConfig,
  stageCinemaKeys,
  type StageCinemaConfig,
} from './stage-fx';
import {
  DEFAULT_LAYER_TRANSITION,
  TRANSITION_OPTIONS,
  layerTransitionKeys,
  readLayerTransition,
  type LayerTransitionConfig,
} from './stage-transitions';
import {
  detectBeatGridFromAudioBuffer,
  readStageBeatGrid,
  snapSmpToBeatGrid,
  stageBeatGridKeys,
  type StageBeatGrid,
} from './stage-beat-sync';
import {
  getStagePhrase, prepareStageAudio, scheduleStageAudio, stageAudioIssueLabels, stageAudioIssueMessage, stageAudioIssues,
  stageSoundForClip, visualSynthesisMotion,
} from './stage-audio';
import { applyDuetScorebook, importLegacyDuet, pruneDuetScenes } from './legacy-duet';
import AudioWaveform from './AudioWaveform.vue';
import StageClipGain from './StageClipGain.vue';
import StageClipGainOverlay from './StageClipGainOverlay.vue';
import StageMediaBin from './StageMediaBin.vue';
import StageMonitor from './StageMonitor.vue';
import StageContextMenu, { type StageContextMenuItem } from './StageContextMenu.vue';
import {
  KEYFRAME_SNAP_SMP, SUBTITLE_COLOR_PRESETS, TRACK_HDR_W, VISUAL_TRACKS, ZOOM_MAX, ZOOM_MIN, ZOOM_RATIO,
  type ActorTransform, type KeyframedTrackId, type ResizeCorner, type StudioAssetItem, type StudioAssetKind, type SubtitleColorPreset, type TransformKeyframe,
} from './stage-types';
import { visibleStageGainPoints } from './stage-gain';
import StudioDirectoryBrowser from './StudioDirectoryBrowser.vue';
import VoiceTransferPanel from './VoiceTransferPanel.vue';
import type { TransferChoice, VoiceTransferResult } from './voice-transfer';
import { disposeStageTract3D } from './stage-tract-3d';
import {
  DEFAULT_STAGE_TRACT_VIEW,
  STAGE_MONITOR_FPS,
  TRACT_3D_ANGLE_OPTIONS,
  TRACT_STYLE_OPTIONS,
  readStageTractViewConfig,
  stageTractViewKeys,
  type StageTractViewConfig,
} from './stage-tract-renderer';
import {
  DEFAULT_SUBTITLE_ANGLE_JITTER,
  DEFAULT_SUBTITLE_COLOR_JITTER,
  DEFAULT_SUBTITLE_JITTER,
  SUBTITLE_COLOR_JITTER_PALETTES,
  SUBTITLE_MAX_ANGLE_JITTER_DEG,
  SUBTITLE_MAX_FONT_PX,
  SUBTITLE_MAX_JITTER_PCT,
  SUBTITLE_MIN_ANGLE_JITTER_DEG,
  SUBTITLE_MIN_JITTER_PCT,
  type StageCaptionBounds,
} from './stage-caption';
import CustomSelect from '@/components/common/CustomSelect.vue';
import VoiceRenderSelect from '@/components/common/VoiceRenderSelect.vue';
import { synthesisGainMode, voiceRenderLabels, voiceRenderMode } from '@/data/voice-renderer';
import { textPoseSource } from '@/data/ipa-pose-source';
import SplitPane from '@/components/common/SplitPane.vue';
import CompactSlider from '@/components/common/CompactSlider.vue';
import IconSvg from '@/components/common/IconSvg.vue';
import {
  SPEAKER_OPTIONS,
  extractSegmentExtras,
  formatTimecode,
  getFullPoseForIpa,
  splitIpaToPhonemes,
} from '@/components/research/research-utils';
import { useI18n } from '@/i18n';

const store = useWorkbenchStore();
const { t, locale: currentLocale } = useI18n();
const stageLookOptions = computed(() => { void currentLocale.value; return STAGE_LOOK_OPTIONS.map(o => ({ ...o })); });
const cameraPresetOptions = computed(() => { void currentLocale.value; return CAMERA_PRESET_OPTIONS.map(o => ({ ...o })); });
const rhythmFxOptions = computed(() => { void currentLocale.value; return RHYTHM_FX_OPTIONS.map(o => ({ ...o })); });
const outroPresetOptions = computed(() => { void currentLocale.value; return OUTRO_PRESET_OPTIONS.map(o => ({ ...o })); });
const rollKeyLabelOptions = computed(() => { void currentLocale.value; return ROLL_KEY_LABEL_OPTIONS.map(o => ({ ...o })); });
const transitionOptions = computed(() => { void currentLocale.value; return TRANSITION_OPTIONS.map(o => ({ ...o })); });
const easingOptions = computed(() => { void currentLocale.value; return EASING_OPTIONS.map(o => ({ ...o })); });
const tract3dAngleOptions = computed(() => { void currentLocale.value; return TRACT_3D_ANGLE_OPTIONS.map(o => ({ ...o })); });
const tractStyleOptions = computed(() => { void currentLocale.value; return TRACT_STYLE_OPTIONS.map(o => ({ ...o })); });
const subtitleColorPresets = computed(() => { void currentLocale.value; return SUBTITLE_COLOR_PRESETS.map(o => ({ ...o })); });
const subtitleColorJitterPalettes = computed(() => { void currentLocale.value; return SUBTITLE_COLOR_JITTER_PALETTES.map(o => ({ ...o })); });
const subtitleRevealOptions = computed(() => [
  { value: 'char_by_char', label: t('studio.stage.ui.reveal.charByChar') },
  { value: 'single_char', label: t('studio.stage.ui.reveal.singleChar') },
  { value: 'word', label: t('studio.stage.ui.reveal.word') },
  { value: 'line', label: t('studio.stage.ui.reveal.line') },
]);
const speakerSelectOptions = computed(() => { void currentLocale.value; return SPEAKER_OPTIONS.map(o => ({ ...o })); });
const activeSpeaker = computed(() => store.project.value.voices[store.activeVoiceId.value]?.speaker ?? 'JD2');

// Resizable panes (local directory starts collapsed so 1440x900 16:10 fits cleanly with zero horizontal scroll)
const directoryOpen = ref(false);
const directoryW = ref(200);
const mediaW = ref(268);
const rightW = ref(276);
const nleH = ref(316);
const mediaBinRef = ref<InstanceType<typeof StageMediaBin> | null>(null);
const stageMonitorRef = ref<InstanceType<typeof StageMonitor> | null>(null);
const subtitleLyricInputRef = ref<HTMLInputElement | null>(null);
const topTitleInputRef = ref<HTMLInputElement | null>(null);
const inspectorTitleInputRef = ref<HTMLInputElement | null>(null);
const titleLocateFlash = ref<'inspector' | 'top' | null>(null);
let titleLocateTimer: ReturnType<typeof setTimeout> | null = null;

const assetKindMap: Partial<Record<AssetRef['kind'], StudioAssetKind>> = { audio: 'audio', video: 'video', image: 'sprite', spritesheet: 'sprite', score: 'jianpu' };
const assetKinds = computed<Record<StudioAssetKind, string>>(() => ({
  jianpu: t('studio.mediaBin.kind.jianpu'),
  audio: t('studio.mediaBin.kind.audio'),
  sprite: t('studio.mediaBin.kind.sprite'),
  video: t('studio.mediaBin.kind.video'),
}));
const focusedAssetId = ref<string | null>(null);
const assets = computed(() => {
  const project = store.project.value;
  const list: StudioAssetItem[] = [];
  for (const id of project.asset_order) {
    const asset = project.assets[id];
    if (!asset) continue;
    const kind = assetKindMap[asset.kind];
    if (!kind) continue;
    const media = sessionMedia.get(id);
    const content = media?.content ?? (asset.role === 'lead_score' ? project.clips[store.activeClipId.value]?.source?.score : undefined);
    const url = mediaUrl(asset);
    const linked = url || media?.audio;
    const linkedPhrase = kind === 'audio' ? Object.values(project.clips).find(c => c.asset_id === id) : undefined;
    // Arranger renders have no original file on disk, so they can only be restored by resending.
    const fromArranger = !linked && kind === 'audio' && (asset.role === 'studio_accompaniment'
      || nleClips.value.some(c => c.assetId === id && (c.arranged || c.arrangerOrigin || c.arrangementVoiceId)));
    const sourceKind: VocalSourceKind | undefined = kind === 'audio'
      ? media?.sourceKind
        ?? media?.transferred?.sourceKind
        ?? (asset.role === 'studio_reconstruct' ? 'audio-reconstruct' : asset.role === 'studio_synthesis' ? 'ipa-synth' : undefined)
        ?? inferPhraseSourceKind(linkedPhrase, Boolean(media?.transferred?.rowsPa?.length))
      : undefined;
    list.push({ id, name: asset.path.split(/[\\/]/).pop() || asset.id, kind, url, content, durationSmp: asset.duration_smp, sourceKind,
      detail: !linked && !content ? (fromArranger ? t('studio.stage.resendFromArrangerHint') : t('studio.stage.relinkOriginalFile')) : kind === 'jianpu' ? t('studio.stage.projectScore') : asset.width_px ? asset.width_px + ' × ' + asset.height_px : asset.duration_smp ? formatTimecode(asset.duration_smp) : assetKinds.value[kind] });
  }
  return list;
});
const focusedAsset = computed(() => assets.value.find(a => a.id === focusedAssetId.value));
const assetDropActive = ref(false);
const projectLoading = ref(false);
const fileInputRef = ref<HTMLInputElement | null>(null);
const dirInputRef = ref<HTMLInputElement | null>(null);
const videoInputRef = ref<HTMLInputElement | null>(null);
const directoryRoot = shallowRef<StageDirectoryFolder | null>(null);
const draggedDirectoryFile = shallowRef<StageDirectoryFile | null>(null);
const directoryFallback = ref(false);
const directoryOpening = ref(false);
const assetAudioTarget = ref<StageAudioTrack>('a2');

async function importFromPicker(event: Event) {
  const input = event.target as HTMLInputElement;
  const files = Array.from(input.files ?? []);
  if (!files.length) return;
  input.value = '';
  await ingestStudioFiles(files);
}
async function browseLocalDirectory() {
  if (directoryOpening.value) return;
  if (directoryFallback.value || !supportsStageDirectoryPicker()) { dirInputRef.value?.click(); return; }
  directoryOpening.value = true;
  try {
    const chosen = await openStageDirectory();
    if (chosen) {
      directoryRoot.value = chosen;
      directoryOpen.value = true;
    }
  } catch (error) {
    if (error instanceof DOMException && error.name === 'AbortError') return;
    directoryFallback.value = true;
    store.pushToast(t('studio.stage.dirFallbackHint'), 'info');
  } finally { directoryOpening.value = false; }
}
function chooseFallbackDirectory(event: Event) {
  const input = event.target as HTMLInputElement;
  const chosen = input.files ? stageFolderFromFiles(input.files) : null;
  if (chosen) {
    directoryRoot.value = chosen;
    directoryOpen.value = true;
  } else {
    store.pushToast(t('studio.stage.dirNoReadable'), 'info');
  }
  input.value = '';
}

function closeDirectory() {
  directoryRoot.value = null;
  draggedDirectoryFile.value = null;
}

function droppedDirectoryFile(transfer: DataTransfer | null) {
  const file = draggedDirectoryFile.value;
  return file && transfer?.getData(STAGE_DIRECTORY_DRAG_TYPE) === file.name ? file : null;
}

function dragOverMediaBin(event: DragEvent) {
  if (projectLoading.value || !event.dataTransfer) return;
  const { types } = event.dataTransfer;
  if (!types.includes('Files') && !types.includes(STAGE_DIRECTORY_DRAG_TYPE)) return;
  event.preventDefault();
  event.dataTransfer.dropEffect = 'copy';
  assetDropActive.value = true;
}

function leaveMediaBin(event: DragEvent) {
  if (!(event.currentTarget as HTMLElement).contains(event.relatedTarget as Node | null)) assetDropActive.value = false;
}

async function dropOnMediaBin(event: DragEvent) {
  assetDropActive.value = false;
  if (projectLoading.value) return;
  const files = Array.from(event.dataTransfer?.files ?? []);
  const directoryFile = droppedDirectoryFile(event.dataTransfer);
  if (directoryFile) {
    try { files.push(await directoryFile.file()); }
    catch { store.pushToast(t('studio.stage.dirReadFailed'), 'warning'); return; }
  }
  if (files.length) await ingestStudioFiles(files);
}


const DEFAULT_ACTOR_TRANSFORM = DEFAULT_TRANSFORMS;
const stageBoxRef = computed<HTMLDivElement | null>(() => stageMonitorRef.value?.stageBoxRef ?? null);

const selectedStageTarget = ref<StageTargetId>('v1');
const selectedVisualLane = ref(0);
const showSafeMargin = ref(false);
const inspectorAudioTab = ref<'mix' | 'phoneme' | 'transfer'>('mix');
const inspectorVisualTab = ref<'main' | 'fx'>('main');

const v1Tract = ref<ActorTransform>({ ...DEFAULT_ACTOR_TRANSFORM.v1, visible: true });
const v2Sprite = ref<ActorTransform>({ ...DEFAULT_ACTOR_TRANSFORM.v2, visible: true });
const v3Sub = ref<ActorTransform & {
  reveal: SubtitleStyleConfig['reveal_mode'];
  fontSizePx: number;
  showIpa: boolean;
  tiltDeg: number;
  textColor: string;
  highlightColor: string;
}>({
  ...DEFAULT_ACTOR_TRANSFORM.v3,
  visible: true,
  reveal: 'single_char',
  fontSizePx: 240,
  showIpa: true,
  tiltDeg: 0,
  textColor: SUBTITLE_COLOR_PRESETS[1].textColor,
  highlightColor: SUBTITLE_COLOR_PRESETS[1].highlightColor,
});

const subtitleJitter = ref<SubtitleJitterConfig>({ ...DEFAULT_SUBTITLE_JITTER });
const subtitleAngleJitter = ref<SubtitleAngleJitterConfig>({ ...DEFAULT_SUBTITLE_ANGLE_JITTER });
const subtitleColorJitter = ref<SubtitleColorJitterConfig>({
  ...DEFAULT_SUBTITLE_COLOR_JITTER,
  colors: [...DEFAULT_SUBTITLE_COLOR_JITTER.colors],
});
const tractRenderStyle = computed(() => stageLayer(store.project.value, 'v1')?.tract_render_style ?? 'natural');
const tractViewConfig = ref<StageTractViewConfig>({ ...DEFAULT_STAGE_TRACT_VIEW });

const layerKeyframes = ref<Record<KeyframedTrackId, TransformKeyframe[]>>({ v1: [], v2: [], v3: [] });
const subLaneKeyframes = ref<Record<string, TransformKeyframe[]>>({});
const hiddenVisualLanes = ref<Record<StageVisualTrack, Set<number>>>({
  v0: new Set(),
  v1: new Set(),
  v2: new Set(),
  v3: new Set(),
});

const activeTransformDragTarget = ref<KeyframedTrackId | null>(null);
const activeTransformDragLane = ref<number>(0);
const stageSnapGuides = ref<{ xPct: number | null; yPct: number | null }>({ xPct: null, yPct: null });

const v0Video = ref({ visible: true, muted: true, opacity: 1, scale: 1 });
const cinemaFx = ref<StageCinemaConfig>({ ...DEFAULT_STAGE_CINEMA });
const layerTransitions = ref<Record<KeyframedTrackId, LayerTransitionConfig>>({
  v1: { ...DEFAULT_LAYER_TRANSITION },
  v2: { ...DEFAULT_LAYER_TRANSITION },
  v3: { ...DEFAULT_LAYER_TRANSITION },
});
const subtitleCaptionFx = ref<StageCaptionFxConfig>({ ...DEFAULT_SUBTITLE_CAPTION_FX });
const beatGrid = shallowRef<StageBeatGrid | null>(null);
const beatSnapEnabled = ref(false);
const analyzingBeats = ref(false);

function laneMapKey(target: KeyframedTrackId, lane: number): string {
  return `${target}/${lane}`;
}

function selectedLaneFor(target: KeyframedTrackId): number {
  return selectedStageTarget.value === target ? selectedVisualLane.value : 0;
}

function getLaneKeyframes(target: KeyframedTrackId, lane = 0): TransformKeyframe[] {
  if (lane <= 0) return layerKeyframes.value[target];
  return subLaneKeyframes.value[laneMapKey(target, lane)] ?? [];
}

function getStageActor(target: KeyframedTrackId): ActorTransform {
  return target === 'v1' ? v1Tract.value : target === 'v2' ? v2Sprite.value : v3Sub.value;
}

function getStageLayerId(target: KeyframedTrackId): string {
  return stageLayer(store.project.value, target)?.id ?? '';
}

function isKeyframedTrack(track: StageTargetId): track is KeyframedTrackId {
  return track === 'v1' || track === 'v2' || track === 'v3';
}

function evalLayerTransformAt(
  keyframes: readonly TransformKeyframe[],
  tSmp: number,
  fallback: Omit<TransformKeyframe, 't_smp'>,
): Omit<TransformKeyframe, 't_smp'> {
  if (keyframes.length === 0) return { ...fallback };
  const sorted = [...keyframes].sort((a, b) => a.t_smp - b.t_smp);
  if (sorted.length === 1 || tSmp <= sorted[0].t_smp) {
    const k = sorted[0];
    return { x: k.x, y: k.y, scale: k.scale, opacity: k.opacity };
  }
  const last = sorted[sorted.length - 1];
  if (tSmp >= last.t_smp) {
    return { x: last.x, y: last.y, scale: last.scale, opacity: last.opacity };
  }
  for (let i = 0; i < sorted.length - 1; i++) {
    const a = sorted[i];
    const b = sorted[i + 1];
    if (tSmp >= a.t_smp && tSmp <= b.t_smp) {
      const span = b.t_smp - a.t_smp;
      if (span <= 0) return { x: b.x, y: b.y, scale: b.scale, opacity: b.opacity };
      const u = resolveEasing(b.ease)((tSmp - a.t_smp) / span);
      return {
        x: Math.round((a.x + (b.x - a.x) * u) * 10) / 10,
        y: Math.round((a.y + (b.y - a.y) * u) * 10) / 10,
        scale: Math.round((a.scale + (b.scale - a.scale) * u) * 100) / 100,
        opacity: Math.round((a.opacity + (b.opacity - a.opacity) * u) * 100) / 100,
      };
    }
  }
  return { x: last.x, y: last.y, scale: last.scale, opacity: last.opacity };
}

function parseProjectTransformKeyframes(
  target: KeyframedTrackId,
  lane = 0,
): TransformKeyframe[] {
  const layer = store.project.value.layers[getStageLayerId(target)];
  const fallback = baseLayerTransform(layer, target, lane);
  const raw = layer?.keys?.[transformKeyForLane(lane)];
  if (!Array.isArray(raw)) return [];
  return raw
    .map((k) => ({
      t_smp: typeof k.t_smp === 'number' && Number.isFinite(k.t_smp) ? Math.max(0, Math.round(k.t_smp)) : 0,
      x: typeof k.x === 'number' && Number.isFinite(k.x) ? k.x : fallback.x,
      y: typeof k.y === 'number' && Number.isFinite(k.y) ? k.y : fallback.y,
      scale: typeof k.scale === 'number' && Number.isFinite(k.scale) ? k.scale : fallback.scale,
      opacity: typeof k.opacity === 'number' && Number.isFinite(k.opacity) ? k.opacity : fallback.opacity,
      ease: parseKeyframeEasing(k.frame),
    }))
    .sort((a, b) => a.t_smp - b.t_smp);
}

function syncActorTransformFromPlayhead(target: KeyframedTrackId): void {
  const lane = selectedLaneFor(target);
  if (activeTransformDragTarget.value === target && activeTransformDragLane.value === lane) return;
  const actor = getStageActor(target);
  const layer = stageLayer(store.project.value, target);
  const useLane = lane > 0 && hasLaneTransformOverride(layer, lane);
  const activeLane = useLane ? lane : 0;
  const evaluated = evalLayerTransformAt(
    getLaneKeyframes(target, activeLane),
    store.playheadSmp.value,
    baseLayerTransform(layer, target, activeLane),
  );
  actor.x = evaluated.x;
  actor.y = evaluated.y;
  actor.scale = evaluated.scale;
  actor.opacity = evaluated.opacity;
}

function syncAllActorTransformsFromPlayhead(): void {
  syncActorTransformFromPlayhead('v1');
  syncActorTransformFromPlayhead('v2');
  syncActorTransformFromPlayhead('v3');
}

// Sync keyframes, visibility & subtitle style from store.project.layers (also invoked on Ctrl+Z / Ctrl+Y)
function hydrateLayersFromProject(): void {
  const project = store.project.value;
  layerKeyframes.value = {
    v1: parseProjectTransformKeyframes('v1', 0),
    v2: parseProjectTransformKeyframes('v2', 0),
    v3: parseProjectTransformKeyframes('v3', 0),
  };
  const nextSub: Record<string, TransformKeyframe[]> = {};
  for (const target of ['v1', 'v2', 'v3'] as const) {
    const count = stageVisualLaneCount(project, target);
    for (let lane = 1; lane < count; lane++) {
      const keys = parseProjectTransformKeyframes(target, lane);
      if (keys.length) nextSub[laneMapKey(target, lane)] = keys;
    }
  }
  subLaneKeyframes.value = nextSub;
  hiddenVisualLanes.value = {
    v0: readVisualLaneHidden(stageLayer(project, 'v0')),
    v1: readVisualLaneHidden(stageLayer(project, 'v1')),
    v2: readVisualLaneHidden(stageLayer(project, 'v2')),
    v3: readVisualLaneHidden(stageLayer(project, 'v3')),
  };
  v1Tract.value.visible = stageLayer(project, 'v1')?.visible ?? true;
  const sprite = stageLayer(store.project.value, 'v2');
  if (sprite) v2Sprite.value.visible = sprite.visible;
  const bg = stageLayer(store.project.value, 'v0');
  v0Video.value.visible = bg?.visible ?? true;
  v0Video.value.opacity = bg?.keys?.transform?.[0]?.opacity ?? 1;
  v0Video.value.scale = bg?.keys?.transform?.[0]?.scale ?? 1;
  cinemaFx.value = readStageCinemaConfig(project);
  beatGrid.value = readStageBeatGrid(project);
  tractViewConfig.value = readStageTractViewConfig(stageLayer(project, 'v1'));
  layerTransitions.value = {
    v1: readLayerTransition(stageLayer(project, 'v1')),
    v2: readLayerTransition(stageLayer(project, 'v2')),
    v3: readLayerTransition(stageLayer(project, 'v3')),
  };
  const subtitle = stageLayer(project, 'v3');
  subtitleCaptionFx.value = readSubtitleCaptionFx(subtitle);
  if (subtitle) {
    v3Sub.value.visible = subtitle.visible;
    const subStyle = subtitle.style;
    subtitleJitter.value = { ...DEFAULT_SUBTITLE_JITTER, ...subStyle?.size_jitter };
    subtitleAngleJitter.value = { ...DEFAULT_SUBTITLE_ANGLE_JITTER, ...subStyle?.angle_jitter };
    const cj = subStyle?.color_jitter;
    subtitleColorJitter.value = {
      ...DEFAULT_SUBTITLE_COLOR_JITTER,
      ...cj,
      colors: Array.isArray(cj?.colors) && cj.colors.length >= 2
        ? [...cj.colors]
        : [...DEFAULT_SUBTITLE_COLOR_JITTER.colors],
    };
    if (subStyle) {
      v3Sub.value.reveal = subStyle.reveal_mode;
      v3Sub.value.showIpa = subStyle.show_ipa;
      v3Sub.value.fontSizePx = subStyle.font_size_px;
      v3Sub.value.tiltDeg = subStyle.tilt_deg;
      v3Sub.value.textColor = subStyle.text_color ?? SUBTITLE_COLOR_PRESETS[1].textColor;
      v3Sub.value.highlightColor = subStyle.highlight_color ?? SUBTITLE_COLOR_PRESETS[1].highlightColor;
    }
  }
  syncAllActorTransformsFromPlayhead();
}

function findKeyframeNearPlayhead(target: KeyframedTrackId, lane = selectedLaneFor(target)): { kf: TransformKeyframe; index: number } | null {
  const t = store.playheadSmp.value;
  const list = getLaneKeyframes(target, lane);
  let bestIdx = -1;
  let bestDist = Number.POSITIVE_INFINITY;
  for (let i = 0; i < list.length; i++) {
    const d = Math.abs(list[i].t_smp - t);
    if (d <= KEYFRAME_SNAP_SMP && d < bestDist) {
      bestDist = d;
      bestIdx = i;
    }
  }
  return bestIdx >= 0 ? { kf: list[bestIdx], index: bestIdx } : null;
}

function findPrevKeyframe(target: KeyframedTrackId, lane = selectedLaneFor(target)): TransformKeyframe | null {
  const near = findKeyframeNearPlayhead(target, lane);
  const threshold = near ? near.kf.t_smp : store.playheadSmp.value - KEYFRAME_SNAP_SMP;
  const list = getLaneKeyframes(target, lane);
  for (let i = list.length - 1; i >= 0; i--) {
    if (list[i].t_smp < threshold) return list[i];
  }
  return null;
}

function findNextKeyframe(target: KeyframedTrackId, lane = selectedLaneFor(target)): TransformKeyframe | null {
  const near = findKeyframeNearPlayhead(target, lane);
  const threshold = near ? near.kf.t_smp : store.playheadSmp.value + KEYFRAME_SNAP_SMP;
  const list = getLaneKeyframes(target, lane);
  for (let i = 0; i < list.length; i++) {
    if (list[i].t_smp > threshold) return list[i];
  }
  return null;
}

function isKeyframeAtPlayhead(target: KeyframedTrackId, kf: TransformKeyframe, lane = 0): boolean {
  const near = findKeyframeNearPlayhead(target, lane);
  return near !== null && near.kf.t_smp === kf.t_smp;
}

function getKeyframeStatus(target: KeyframedTrackId, lane = selectedLaneFor(target)): {
  count: number;
  near: { kf: TransformKeyframe; index: number } | null;
  prev: TransformKeyframe | null;
  next: TransformKeyframe | null;
  statusText: string;
} {
  const list = getLaneKeyframes(target, lane);
  const near = findKeyframeNearPlayhead(target, lane);
  const prev = findPrevKeyframe(target, lane);
  const next = findNextKeyframe(target, lane);
  let statusText = lane > 0 && !hasLaneTransformOverride(stageLayer(store.project.value, target), lane) ? t('studio.stage.kfInheritMain') : t('studio.stage.kfStatic');
  if (near) {
    statusText = t('studio.stage.kfAtIndex', { index: near.index + 1, tc: formatTimecode(near.kf.t_smp) });
  } else if (prev && next) {
    statusText = t('studio.stage.kfTransitioning');
  } else if (list.length > 0) {
    statusText = t('studio.stage.kfHoldEdge');
  }
  return { count: list.length, near, prev, next, statusText };
}

const activeKeyframeTrack = computed<KeyframedTrackId | null>(() =>
  isKeyframedTrack(selectedStageTarget.value) ? selectedStageTarget.value : null,
);

const activeVisualLaneHasOverride = computed(() => {
  const target = activeKeyframeTrack.value;
  if (!target || selectedVisualLane.value <= 0) return false;
  return hasLaneTransformOverride(stageLayer(store.project.value, target), selectedVisualLane.value);
});

const activeKfStatus = computed(() =>
  activeKeyframeTrack.value ? getKeyframeStatus(activeKeyframeTrack.value, selectedVisualLane.value) : null,
);

function setLaneKeyframesLocal(target: KeyframedTrackId, lane: number, sorted: TransformKeyframe[]): void {
  if (lane <= 0) {
    layerKeyframes.value = { ...layerKeyframes.value, [target]: sorted };
  } else {
    const next = { ...subLaneKeyframes.value };
    if (sorted.length) next[laneMapKey(target, lane)] = sorted;
    else delete next[laneMapKey(target, lane)];
    subLaneKeyframes.value = next;
  }
}

function commitLayerKeyframes(
  target: KeyframedTrackId,
  nextKeys: TransformKeyframe[],
  label: string,
  lane = selectedLaneFor(target),
): void {
  const sorted = [...nextKeys]
    .map((k) => ({
      t_smp: Math.max(0, Math.round(k.t_smp)),
      x: Math.round(k.x * 10) / 10,
      y: Math.round(k.y * 10) / 10,
      scale: Math.round(k.scale * 100) / 100,
      opacity: Math.round(k.opacity * 100) / 100,
      ease: k.ease ?? 'linear',
    }))
    .sort((a, b) => a.t_smp - b.t_smp);
  setLaneKeyframesLocal(target, lane, sorted);
  const actor = getStageActor(target);
  store.executeCommand({
    type: 'visual.set_keys',
    label,
    payload: {
      layer_id: getStageLayerId(target),
      ...(lane <= 0 ? { visible: actor.visible } : {}),
      keys: {
        [transformKeyForLane(lane)]: sorted.map(({ ease, ...rest }) => {
          const frame = encodeKeyframeEasing(ease);
          return frame ? { ...rest, frame } : rest;
        }),
      },
    },
  });
}

function clearSubLaneTransformOverride(target: KeyframedTrackId, lane: number): void {
  if (lane <= 0) return;
  setLaneKeyframesLocal(target, lane, []);
  store.executeCommand({
    type: 'visual.set_keys',
    label: t('studio.stage.cmdRestoreInherit', { target: target.toUpperCase(), lane: lane + 1 }),
    payload: {
      layer_id: getStageLayerId(target),
      keys: {
        [transformKeyForLane(lane)]: [],
        [baseTransformKeyForLane(lane)]: [],
      },
    },
  });
  syncActorTransformFromPlayhead(target);
}

function updateActiveKeyframeEasing(target: KeyframedTrackId, value: string | number, lane = selectedLaneFor(target)): void {
  const near = findKeyframeNearPlayhead(target, lane);
  if (!near) return;
  const ease = String(value) as EasingName;
  const list = getLaneKeyframes(target, lane).map((k, idx) => idx === near.index ? { ...k, ease } : { ...k });
  commitLayerKeyframes(target, list, t('studio.stage.cmdSetEasing', { target: target.toUpperCase() }), lane);
}

function commitLayerVisibility(target: KeyframedTrackId): void {
  const actor = getStageActor(target);
  store.executeCommand({
    type: 'visual.set_keys',
    label: t('studio.stage.cmdToggleLayerVis', { action: actor.visible ? t('studio.stage.actionShow') : t('studio.stage.actionHide'), target: target.toUpperCase() }),
    payload: { layer_id: getStageLayerId(target), visible: actor.visible },
  });
}

function upsertKeyframeAtPlayhead(
  target: KeyframedTrackId,
  label?: string,
  notify = false,
  lane = selectedLaneFor(target),
): void {
  const actor = getStageActor(target);
  const tSmp = Math.max(0, Math.round(store.playheadSmp.value));
  const list = getLaneKeyframes(target, lane).map((k) => ({ ...k }));
  const near = findKeyframeNearPlayhead(target, lane);
  const laneTag = lane > 0 ? t('studio.stage.laneTag', { lane: lane + 1 }) : '';
  if (near) {
    list[near.index] = {
      t_smp: near.kf.t_smp,
      x: actor.x,
      y: actor.y,
      scale: actor.scale,
      opacity: actor.opacity,
      ease: near.kf.ease ?? 'linear',
    };
    commitLayerKeyframes(
      target,
      list,
      label ?? t('studio.stage.cmdUpdateKf', { target: target.toUpperCase(), laneTag, tc: formatTimecode(near.kf.t_smp) }),
      lane,
    );
    if (notify) {
      store.pushToast(t('studio.stage.toastUpdatedKf', { target: target.toUpperCase(), laneTag, tc: formatTimecode(near.kf.t_smp) }), 'success', 2000);
    }
  } else {
    list.push({
      t_smp: tSmp,
      x: actor.x,
      y: actor.y,
      scale: actor.scale,
      opacity: actor.opacity,
    });
    commitLayerKeyframes(
      target,
      list,
      label ?? t('studio.stage.cmdAddKf', { target: target.toUpperCase(), laneTag, tc: formatTimecode(tSmp) }),
      lane,
    );
    if (notify) {
      store.pushToast(t('studio.stage.toastAddedKf', { tc: formatTimecode(tSmp), target: target.toUpperCase(), laneTag }), 'success', 2000);
    }
  }
}

const autoKeyframe = ref(true);

function commitTransformEdit(target: KeyframedTrackId, label = t('studio.stage.cmdAdjustTransform', { target: target.toUpperCase() }), lane = selectedLaneFor(target)) {
  const keys = getLaneKeyframes(target, lane);
  if (!keys.length) {
    const { x, y, scale, opacity } = getStageActor(target);
    store.executeCommand({
      type: 'visual.set_keys',
      label,
      payload: {
        layer_id: getStageLayerId(target),
        keys: { [baseTransformKeyForLane(lane)]: [{ t_smp: 0, x, y, scale, opacity }] },
      },
    });
  } else if (findKeyframeNearPlayhead(target, lane) || autoKeyframe.value) {
    upsertKeyframeAtPlayhead(target, label, false, lane);
  } else {
    syncActorTransformFromPlayhead(target);
    store.pushToast(t('studio.stage.toastNoKfHere'), 'info');
  }
}

function resetActorTransform(target: KeyframedTrackId, lane = selectedLaneFor(target)): void {
  const def = DEFAULT_ACTOR_TRANSFORM[target];
  const actor = getStageActor(target);
  actor.x = def.x;
  actor.y = def.y;
  actor.scale = def.scale;
  actor.opacity = def.opacity;
  commitTransformEdit(target, t('studio.stage.cmdResetTransform', { target: target.toUpperCase() }), lane);
}

function deleteKeyframeAtPlayhead(target: KeyframedTrackId, lane = selectedLaneFor(target)): void {
  const near = findKeyframeNearPlayhead(target, lane);
  if (!near) {
    store.pushToast(t('studio.stage.toastPlayheadNotOnKf'), 'warning', 1800);
    return;
  }
  const nextKeys = getLaneKeyframes(target, lane).filter((_, idx) => idx !== near.index);
  commitLayerKeyframes(
    target,
    nextKeys,
    t('studio.stage.cmdDeleteKf', { target: target.toUpperCase(), tc: formatTimecode(near.kf.t_smp) }),
    lane,
  );
  syncActorTransformFromPlayhead(target);
  store.pushToast(t('studio.stage.toastDeletedKf', { target: target.toUpperCase(), tc: formatTimecode(near.kf.t_smp) }), 'info', 2000);
}

function jumpToPrevKeyframe(target: KeyframedTrackId, lane = selectedLaneFor(target)): void {
  const prev = findPrevKeyframe(target, lane);
  if (prev) store.playheadSmp.value = prev.t_smp;
}

function jumpToNextKeyframe(target: KeyframedTrackId, lane = selectedLaneFor(target)): void {
  const next = findNextKeyframe(target, lane);
  if (next) store.playheadSmp.value = next.t_smp;
}

function commitTractRenderStyle(value: string | number): void {
  const option = TRACT_STYLE_OPTIONS.find(item => item.value === value);
  const current = store.project.value;
  const existingLayer = stageLayer(current, 'v1');
  if (!existingLayer || !option || existingLayer.tract_render_style === option.value) return;
  const project: VcProject = {
    ...current,
    layers: {
      ...current.layers,
      [existingLayer.id]: { ...existingLayer, tract_render_style: option.value },
    },
  };
  store.executeCommand({ type: 'project.replace', label: t('studio.stage.cmdChangeTractStyle'), payload: { project } });
}

function commitTractViewConfig(patch: Partial<StageTractViewConfig>, label = t('studio.stage.cmdAdjustTractView')): void {
  const next: StageTractViewConfig = { ...tractViewConfig.value, ...patch };
  tractViewConfig.value = next;
  const layer = stageLayer(store.project.value, 'v1');
  if (!layer) return;
  store.executeCommand({
    type: 'visual.set_keys',
    label,
    payload: { layer_id: layer.id, keys: { tract_view: stageTractViewKeys(next) } },
  });
}

function commitSubtitleStyle(style: Partial<SubtitleStyleConfig>): void {
  const res = store.executeCommand({ type: 'subtitle.style', label: t('studio.stage.cmdUpdateSubStyle'), payload: style });
  if (!res.ok) store.pushToast(res.error?.hint ?? t('studio.stage.toastSubStyleFailed'), 'warning');
}

function commitSubtitleCaptionFx(patch: Partial<StageCaptionFxConfig>, label = t('studio.stage.cmdUpdateSubFx')): void {
  const next: StageCaptionFxConfig = { ...subtitleCaptionFx.value, ...patch };
  subtitleCaptionFx.value = next;
  const layerId = getStageLayerId('v3');
  if (!layerId) return;
  store.executeCommand({
    type: 'visual.set_keys',
    label,
    payload: {
      layer_id: layerId,
      keys: { caption_fx: subtitleCaptionFxKeys(next) },
    },
  });
}

function applySubtitleColorPreset(preset: SubtitleColorPreset): void {
  v3Sub.value.textColor = preset.textColor;
  v3Sub.value.highlightColor = preset.highlightColor;
  const nextFx: StageCaptionFxConfig = {
    ...subtitleCaptionFx.value,
    customColors: preset.customColors,
    strokeEnabled: preset.strokeEnabled,
    strokeColor: preset.strokeColor,
  };
  subtitleCaptionFx.value = nextFx;
  const layerId = getStageLayerId('v3');
  const commands: WorkbenchCommand[] = [
    { type: 'subtitle.style', payload: { text_color: preset.textColor, highlight_color: preset.highlightColor } },
  ];
  if (layerId) {
    commands.push({ type: 'visual.set_keys', payload: { layer_id: layerId, keys: { caption_fx: subtitleCaptionFxKeys(nextFx) } } });
  }
  store.executeCommand({ type: 'batch', label: t('studio.stage.cmdApplySubPreset', { label: preset.label }), payload: { commands } });
}

function onSubtitleColorPick(field: 'text_color' | 'highlight_color', hex: string): void {
  if (!/^#[0-9a-fA-F]{6}$/.test(hex)) return;
  if (field === 'text_color') v3Sub.value.textColor = hex;
  else v3Sub.value.highlightColor = hex;
  const commands: WorkbenchCommand[] = [
    { type: 'subtitle.style', payload: { [field]: hex } },
  ];
  if (!subtitleCaptionFx.value.customColors) {
    const nextFx: StageCaptionFxConfig = { ...subtitleCaptionFx.value, customColors: true };
    subtitleCaptionFx.value = nextFx;
    const layerId = getStageLayerId('v3');
    if (layerId) {
      commands.push({ type: 'visual.set_keys', payload: { layer_id: layerId, keys: { caption_fx: subtitleCaptionFxKeys(nextFx) } } });
    }
  }
  store.executeCommand({ type: 'batch', label: t('studio.stage.cmdCustomSubColors'), payload: { commands } });
}

function commitSubtitleJitter(): void {
  const jitter = { ...subtitleJitter.value };
  if (!Number.isFinite(jitter.min_pct) || !Number.isFinite(jitter.max_pct) || !Number.isSafeInteger(jitter.seed)
      || jitter.min_pct < SUBTITLE_MIN_JITTER_PCT || jitter.max_pct > SUBTITLE_MAX_JITTER_PCT || jitter.min_pct > jitter.max_pct) {
    store.pushToast(t('studio.stage.toastSizeJitterInvalid'), 'warning');
    subtitleJitter.value = { ...DEFAULT_SUBTITLE_JITTER, ...stageLayer(store.project.value, 'v3')?.style?.size_jitter };
    return;
  }
  commitSubtitleStyle({ size_jitter: jitter });
}

function commitSubtitleAngleJitter(): void {
  const jitter = { ...subtitleAngleJitter.value };
  if (!Number.isFinite(jitter.min_deg) || !Number.isFinite(jitter.max_deg) || !Number.isSafeInteger(jitter.seed)
      || jitter.min_deg < SUBTITLE_MIN_ANGLE_JITTER_DEG || jitter.max_deg > SUBTITLE_MAX_ANGLE_JITTER_DEG || jitter.min_deg > jitter.max_deg) {
    store.pushToast(t('studio.stage.toastAngleJitterInvalid'), 'warning');
    subtitleAngleJitter.value = { ...DEFAULT_SUBTITLE_ANGLE_JITTER, ...stageLayer(store.project.value, 'v3')?.style?.angle_jitter };
    return;
  }
  commitSubtitleStyle({ angle_jitter: jitter });
}

function commitSubtitleColorJitter(): void {
  const jitter: SubtitleColorJitterConfig = {
    enabled: Boolean(subtitleColorJitter.value.enabled),
    mode: subtitleColorJitter.value.mode === 'gradient' ? 'gradient' : 'palette',
    palette_id: subtitleColorJitter.value.palette_id || SUBTITLE_COLOR_JITTER_PALETTES[0].id,
    colors: [...subtitleColorJitter.value.colors],
    seed: Number(subtitleColorJitter.value.seed),
  };
  if (!Number.isSafeInteger(jitter.seed) || jitter.colors.length < 2 || jitter.colors.length > 8
      || !jitter.colors.every(c => /^#[0-9a-fA-F]{6}$/.test(c))) {
    store.pushToast(t('studio.stage.toastColorJitterInvalid'), 'warning');
    const saved = stageLayer(store.project.value, 'v3')?.style?.color_jitter;
    subtitleColorJitter.value = {
      ...DEFAULT_SUBTITLE_COLOR_JITTER,
      ...saved,
      colors: Array.isArray(saved?.colors) && saved.colors.length >= 2
        ? [...saved.colors]
        : [...DEFAULT_SUBTITLE_COLOR_JITTER.colors],
    };
    return;
  }
  commitSubtitleStyle({ color_jitter: jitter });
}

function selectSubtitleColorJitterPalette(paletteId: string): void {
  const preset = SUBTITLE_COLOR_JITTER_PALETTES.find(item => item.id === paletteId);
  if (!preset) return;
  subtitleColorJitter.value = {
    ...subtitleColorJitter.value,
    enabled: true,
    palette_id: preset.id,
    colors: preset.id === 'custom' && subtitleColorJitter.value.colors.length >= 2
      ? subtitleColorJitter.value.colors.slice(0, 3)
      : [...preset.colors],
  };
  commitSubtitleColorJitter();
}

function setSubtitleColorJitterMode(mode: 'palette' | 'gradient'): void {
  subtitleColorJitter.value = { ...subtitleColorJitter.value, mode };
  commitSubtitleColorJitter();
}

function updateSubtitleColorJitterStop(index: number, hex: string): void {
  if (!/^#[0-9a-fA-F]{6}$/.test(hex)) return;
  const nextColors = [...subtitleColorJitter.value.colors];
  nextColors[index] = hex;
  subtitleColorJitter.value = {
    ...subtitleColorJitter.value,
    palette_id: 'custom',
    colors: nextColors,
  };
  commitSubtitleColorJitter();
}

function jitterPalettePreviewStyle(colors: readonly string[], mode: 'palette' | 'gradient'): Record<string, string> {
  if (colors.length < 2) return {};
  if (mode === 'gradient') {
    return { backgroundImage: `linear-gradient(90deg, ${colors.join(', ')})` };
  }
  const step = 100 / colors.length;
  const stops = colors.map((c, i) => `${c} ${(i * step).toFixed(1)}% ${((i + 1) * step).toFixed(1)}%`);
  return { backgroundImage: `linear-gradient(90deg, ${stops.join(', ')})` };
}

function commitBackground(): void {
  const bg = stageLayer(store.project.value, 'v0');
  if (bg) store.executeCommand({ type: 'visual.set_keys', label: t('studio.stage.cmdAdjustBg'), payload: { layer_id: bg.id, visible: v0Video.value.visible, keys: { transform: [{ t_smp: 0, opacity: v0Video.value.opacity, scale: v0Video.value.scale }] } } });
}

function commitCinemaFx(patch: Partial<StageCinemaConfig>, label = t('studio.stage.cmdUpdateCinema')): void {
  const next: StageCinemaConfig = { ...cinemaFx.value, ...patch };
  cinemaFx.value = next;
  const bg = stageLayer(store.project.value, 'v0');
  if (!bg) return;
  store.executeCommand({
    type: 'visual.set_keys',
    label,
    payload: { layer_id: bg.id, keys: { cinema_fx: stageCinemaKeys(next) } },
  });
}

function onStageTitleInput(event: Event): void {
  const val = (event.target as HTMLInputElement).value.slice(0, 24);
  cinemaFx.value = { ...cinemaFx.value, lookTitle: val };
}

function onStageTitleCommit(event: Event): void {
  const val = (event.target as HTMLInputElement).value.slice(0, 24);
  const persisted = readStageCinemaConfig(store.project.value).lookTitle;
  if (val !== persisted) {
    commitCinemaFx({ lookTitle: val }, t('studio.stage.cmdEditTitle'));
  } else if (cinemaFx.value.lookTitle !== val) {
    cinemaFx.value = { ...cinemaFx.value, lookTitle: val };
  }
}

function clearStageTitle(): void {
  commitCinemaFx({ lookTitle: '' }, t('studio.stage.cmdClearTitle'));
}

function commitLayerTransition(target: KeyframedTrackId, patch: Partial<LayerTransitionConfig>): void {
  const next: LayerTransitionConfig = { ...layerTransitions.value[target], ...patch };
  layerTransitions.value = { ...layerTransitions.value, [target]: next };
  const layerId = getStageLayerId(target);
  if (!layerId) return;
  store.executeCommand({
    type: 'visual.set_keys',
    label: t('studio.stage.cmdSetTransition', { target: target.toUpperCase() }),
    payload: { layer_id: layerId, keys: { transition_fx: layerTransitionKeys(next) } },
  });
}

async function analyzeTimelineBeats(): Promise<void> {
  if (analyzingBeats.value) return;
  const selected = selectedNleClip.value;
  const candidate = (selected && isStageAudioTrack(selected.track) && selected.assetId && sessionMedia.get(selected.assetId)?.audio)
    ? selected
    : nleClips.value.find(c => c.track === 'a3' && c.assetId && sessionMedia.get(c.assetId)?.audio)
      ?? nleClips.value.find(c => isStageAudioTrack(c.track) && c.assetId && sessionMedia.get(c.assetId)?.audio)
      ?? nleClips.value.find(c => isStageVocalTrack(c.track));
  if (!candidate) {
    store.pushToast(t('studio.stage.toastNoBeatAudio'), 'info');
    return;
  }
  analyzingBeats.value = true;
  try {
    let buffer = candidate.assetId ? sessionMedia.get(candidate.assetId)?.audio : undefined;
    let offsetSmp = candidate.startSmp - candidate.sourceStartSmp;
    if (!buffer) {
      const resolved = await stageSoundForClip(store, candidate);
      buffer = resolved.buffer;
      offsetSmp = candidate.startSmp + resolved.sourceOriginSmp - candidate.sourceStartSmp;
    }
    const grid = detectBeatGridFromAudioBuffer(buffer, {
      offsetSmp: Math.max(0, offsetSmp),
      sourceLabel: candidate.label,
    });
    if (!grid.beatsSmp.length) {
      store.pushToast(t('studio.stage.toastBeatTooShort'), 'warning');
      return;
    }
    const bg = stageLayer(store.project.value, 'v0');
    if (bg) {
      store.executeCommand({
        type: 'visual.set_keys',
        label: t('studio.stage.cmdDetectBeats', { bpm: grid.bpm }),
        payload: { layer_id: bg.id, keys: { beat_grid: stageBeatGridKeys(grid) } },
      });
    }
    beatGrid.value = grid;
    beatSnapEnabled.value = true;
    store.pushToast(
      t('studio.stage.toastBeatDetected', { label: candidate.label, bpm: grid.bpm, count: grid.beatsSmp.length, conf: Math.round(grid.confidence * 100) }),
      'success',
      3200,
    );
  } catch (error) {
    store.pushToast(error instanceof Error ? error.message : t('studio.stage.toastBeatFailed'), 'warning');
  } finally {
    analyzingBeats.value = false;
  }
}

function clearTimelineBeats(): void {
  const bg = stageLayer(store.project.value, 'v0');
  if (bg) {
    store.executeCommand({
      type: 'visual.set_keys',
      label: t('studio.stage.cmdClearBeats'),
      payload: { layer_id: bg.id, keys: { beat_grid: [] } },
    });
  }
  beatGrid.value = null;
  beatSnapEnabled.value = false;
}

function onStageBackdropClick(e: MouseEvent): void {
  if ((e.target as HTMLElement | null)?.closest('.stage-actor')) return;
  inspectStageActor('v0');
}

// Direct-Manipulation Drag, Smart Center/Safe-Margin Snapping & 4-Corner Resize on 16:9 Stage
const resizingTarget = ref<KeyframedTrackId | null>(null);
const STAGE_SNAP_TARGETS = [5, 50, 95] as const;
const STAGE_SNAP_THRESHOLD_PCT = 1.4;

function snapStageCoord(value: number, bypass: boolean): { value: number; guide: number | null } {
  if (bypass) return { value, guide: null };
  for (const anchor of STAGE_SNAP_TARGETS) {
    if (Math.abs(value - anchor) <= STAGE_SNAP_THRESHOLD_PCT) {
      return { value: anchor, guide: anchor };
    }
  }
  return { value, guide: null };
}

function startStageActorDrag(target: KeyframedTrackId, e: PointerEvent, clipId?: string): void {
  if ((e.target as HTMLElement | null)?.closest('.stage-resize-handle')) return;
  e.preventDefault();
  e.stopPropagation();
  inspectStageActor(target, clipId);
  const stageEl = stageBoxRef.value;
  if (!stageEl) return;
  const lane = selectedLaneFor(target);
  const actor = getStageActor(target);
  const startX = e.clientX;
  const startY = e.clientY;
  const origX = actor.x;
  const origY = actor.y;
  activeTransformDragTarget.value = target;
  activeTransformDragLane.value = lane;

  const onMove = (ev: PointerEvent) => {
    const scale = getCurrentPageScale();
    const rect = stageEl.getBoundingClientRect();
    const unscaledW = Math.max(1, rect.width / scale);
    const unscaledH = Math.max(1, rect.height / scale);
    const dxPct = (((ev.clientX - startX) / scale) / unscaledW) * 100;
    const dyPct = (((ev.clientY - startY) / scale) / unscaledH) * 100;
    const rawX = Math.max(5, Math.min(95, origX + dxPct));
    const rawY = Math.max(8, Math.min(94, origY + dyPct));
    const snappedX = snapStageCoord(rawX, ev.altKey);
    const snappedY = snapStageCoord(rawY, ev.altKey);
    actor.x = Math.round(snappedX.value * 10) / 10;
    actor.y = Math.round(snappedY.value * 10) / 10;
    stageSnapGuides.value = { xPct: snappedX.guide, yPct: snappedY.guide };
  };
  const captureEl = e.currentTarget as HTMLElement | null;
  try { captureEl?.setPointerCapture?.(e.pointerId); } catch { /* noop */ }
  const onUp = () => {
    try { captureEl?.releasePointerCapture?.(e.pointerId); } catch { /* noop */ }
    activeTransformDragTarget.value = null;
    stageSnapGuides.value = { xPct: null, yPct: null };
    window.removeEventListener('pointermove', onMove);
    window.removeEventListener('pointerup', onUp);
    window.removeEventListener('pointercancel', onUp);
    if (actor.x !== origX || actor.y !== origY) {
      commitTransformEdit(target, t('studio.stage.cmdDragPos', { target: target.toUpperCase(), x: actor.x, y: actor.y }), lane);
    }
  };
  window.addEventListener('pointermove', onMove);
  window.addEventListener('pointerup', onUp);
  window.addEventListener('pointercancel', onUp);
}

function startStageActorResize(target: KeyframedTrackId, _corner: ResizeCorner, e: PointerEvent, clipId?: string): void {
  e.preventDefault();
  e.stopPropagation();
  inspectStageActor(target, clipId);
  const stageEl = stageBoxRef.value;
  if (!stageEl) return;
  const lane = selectedLaneFor(target);
  const actor = getStageActor(target);
  const origScale = actor.scale;
  const pageScale = getCurrentPageScale();
  const actorBoxEl = (e.currentTarget as HTMLElement | null)?.closest('.stage-actor') as HTMLElement | null;
  const rect = stageEl.getBoundingClientRect();
  const boxRect = actorBoxEl?.getBoundingClientRect();
  const cxRatio = boxRect && rect.width > 0 ? (boxRect.left + boxRect.width / 2 - rect.left) / rect.width : actor.x / 100;
  const cyRatio = boxRect && rect.height > 0 ? (boxRect.top + boxRect.height / 2 - rect.top) / rect.height : actor.y / 100;
  const cx = rect.left + cxRatio * rect.width;
  const cy = rect.top + cyRatio * rect.height;
  const d0 = Math.max(12, Math.hypot((e.clientX - cx) / pageScale, (e.clientY - cy) / pageScale));

  resizingTarget.value = target;
  activeTransformDragTarget.value = target;
  activeTransformDragLane.value = lane;

  const onMove = (ev: PointerEvent) => {
    const s = getCurrentPageScale();
    const curRect = stageEl.getBoundingClientRect();
    const curCx = curRect.left + cxRatio * curRect.width;
    const curCy = curRect.top + cyRatio * curRect.height;
    const d1 = Math.max(4, Math.hypot((ev.clientX - curCx) / s, (ev.clientY - curCy) / s));
    const nextScale = Math.max(0.25, Math.min(2.6, origScale * (d1 / d0)));
    actor.scale = Math.round(nextScale * 100) / 100;
  };
  const captureEl = e.currentTarget as HTMLElement | null;
  try { captureEl?.setPointerCapture?.(e.pointerId); } catch { /* noop */ }
  const onUp = () => {
    try { captureEl?.releasePointerCapture?.(e.pointerId); } catch { /* noop */ }
    resizingTarget.value = null;
    activeTransformDragTarget.value = null;
    window.removeEventListener('pointermove', onMove);
    window.removeEventListener('pointerup', onUp);
    window.removeEventListener('pointercancel', onUp);
    if (actor.scale !== origScale) {
      commitTransformEdit(target, t('studio.stage.cmdScaleActor', { target: target.toUpperCase(), pct: Math.round(actor.scale * 100) }), lane);
    }
  };
  window.addEventListener('pointermove', onMove);
  window.addEventListener('pointerup', onUp);
  window.addEventListener('pointercancel', onUp);
}

function nudgeStageActor(target: KeyframedTrackId, dxPct: number, dyPct: number, clipId?: string): void {
  inspectStageActor(target, clipId);
  const lane = selectedLaneFor(target);
  const actor = getStageActor(target);
  actor.x = Math.round(Math.max(5, Math.min(95, actor.x + dxPct)) * 10) / 10;
  actor.y = Math.round(Math.max(8, Math.min(94, actor.y + dyPct)) * 10) / 10;
  commitTransformEdit(target, t('studio.stage.cmdNudgePos', { target: target.toUpperCase(), x: actor.x, y: actor.y }), lane);
}

function onStageSubtitleDblClick(clipId?: string): void {
  inspectStageActor('v3', clipId);
  inspectorVisualTab.value = 'main';
  void nextTick(() => {
    const input = subtitleLyricInputRef.value;
    if (input) {
      input.focus();
      input.select();
    }
  });
}

function triggerTitleLocateFlash(target: 'inspector' | 'top'): void {
  if (titleLocateTimer) clearTimeout(titleLocateTimer);
  titleLocateFlash.value = null;
  void nextTick(() => {
    titleLocateFlash.value = target;
    titleLocateTimer = setTimeout(() => {
      titleLocateFlash.value = null;
      titleLocateTimer = null;
    }, 1200);
  });
}

function onStageTitleLocate(): void {
  focusedAssetId.value = null;
  inspectStageActor('v0');
  inspectorVisualTab.value = 'main';
  void nextTick(() => {
    const inspectorInput = inspectorTitleInputRef.value;
    const inspectorVisible = Boolean(
      inspectorInput
      && inspectorInput.isConnected
      && inspectorInput.getBoundingClientRect().width > 0
      && inspectorInput.getBoundingClientRect().height > 0,
    );
    if (inspectorInput && inspectorVisible) {
      const reducedMotion = typeof window !== 'undefined'
        && Boolean(window.matchMedia?.('(prefers-reduced-motion: reduce)').matches);
      inspectorInput.scrollIntoView({
        block: 'center',
        inline: 'nearest',
        behavior: reducedMotion ? 'auto' : 'smooth',
      });
      inspectorInput.focus({ preventScroll: true });
      inspectorInput.select();
      triggerTitleLocateFlash('inspector');
      return;
    }
    const topInput = topTitleInputRef.value;
    if (topInput) {
      topInput.focus();
      topInput.select();
      triggerTitleLocateFlash('top');
    }
  });
}

function tractLabelForClip(clipId?: string): string {
  if (!clipId) return t('studio.monitor.v1Actor');
  const group = companionGroupMap.value.get(clipId);
  if (group) return `V1 · ${group.badge}`;
  const clip = nleClips.value.find(c => c.id === clipId);
  if (clip?.visualLane) return t('studio.stage.v1SubLane', { lane: clip.visualLane + 1 });
  return clip?.label ? t('studio.stage.v1ClipLabel', { label: clip.label.slice(0, 14) }) : t('studio.monitor.v1Actor');
}

const importingArrangement = ref(false);
let stageMounted = true;

async function receiveWorkspaceAudio() {
  const transfer = takeWorkspaceAudio('studio');
  if (!transfer) return;
  importingArrangement.value = Boolean(transfer.arrangement || transfer.stems?.length);
  const wasEmpty = !nleClips.value.length;
  try {
    if (transfer.stems?.length) await applyArrangementStems(transfer.stems);
    else await applyWorkspaceAudio(transfer);
    if (stageMounted && wasEmpty && nleClips.value.length) {
      await nextTick();
      fitTimeline();
    }
  } catch (error) {
    if (stageMounted) store.pushToast(error instanceof Error ? error.message : String(error), 'warning');
  } finally {
    importingArrangement.value = false;
  }
}

async function applyArrangementStems(stems: NonNullable<WorkspaceAudio['stems']>) {
  const hold = holdSessionMedia();
  try {
    await commitArrangementStems(stems, hold);
  } finally {
    // Release the import guard, then reclaim media that never made it into the project.
    hold.release();
    pruneSessionMedia(store.getRestorableAssetIds());
  }
}

async function commitArrangementStems(stems: NonNullable<WorkspaceAudio['stems']>, hold: SessionMediaHold) {
  const id=store.project.value.id;
  if(stems.length>12) throw new Error(t('studio.stage.errMax12Tracks'));
  const assets=[];
  for(const stem of stems) assets.push(await importMedia(stem.file,stem.audio,hold));
  if(!stageMounted || id!==store.project.value.id) return;
  const project:VcProject=JSON.parse(JSON.stringify(store.project.value));
  const layer=stageLayer(project,'v0');
  if(!layer) throw new Error(t('studio.stage.errMissingTimeline'));
  const maxStemLength = assets.reduce((acc, asset) => Math.max(acc, asset.duration_smp ?? 0), 0);
  const { sequence: before, replacedImplicitDefault } = prepareTransferBaseTimeline(
    project,
    store.activeClipId.value,
    { clipLengthSmp: maxStemLength },
  );
  const start = replacedImplicitDefault || !before.some(c => isStageAudioTrack(c.track)) ? 0 : store.playheadSmp.value;
  const sequence=[...before];
  const tracks=stageAudioSettings(project);
  const used=new Set<string>();
  const placements:NleClip[]=[];
  for(const [i,stem] of stems.entries()) {
    const asset=assets[i], length=asset.duration_smp;
    if (!length || asset.kind!=='audio') throw new Error(t('studio.stage.errUnreadableStem'));
    const candidates=Array.from({length:12},(_,n)=>('a'+(n+1)) as StageAudioTrack);
    const target=candidates.find(t=>!used.has(t) && (!stem.clip || t!=='a3') && !sequence.some(c=>c.track===t && c.startSmp<start+length && c.endSmp>start));
    if(!target) throw new Error(t('studio.stage.errNoFreeTrack'));
    used.add(target);
    const existingTrack = tracks.find(t=>t.id===target);
    if (!existingTrack) {
      tracks.push({id:target,name:stem.label.slice(0,60),gain:1,muted:false});
    } else if (!before.some(c=>c.track===target) && stem.label.trim()) {
      existingTrack.name = stem.label.slice(0,60);
    }
    if(!project.assets[asset.id]) project.asset_order.push(asset.id);
    project.assets[asset.id]=asset;
    const phrase=stem.clip ? withImportedTractFrames(stem.clip,stem.frames ?? []) : undefined;
    if(phrase) {phrase.id=crypto.randomUUID();phrase.asset_id=asset.id;project.clips[phrase.id]=phrase;project.clip_order.push(phrase.id);}
    const placement:NleClip={id:crypto.randomUUID(),label:stem.label,track:target,assetId:asset.id,phraseId:phrase?.id,arranged:true,arrangerOrigin:{clipId:stem.sourceClipId,partId:stem.partId},sourceKind:stem.sourceKind,startSmp:start,endSmp:start+length,sourceStartSmp:0,sourceLength:length};
    sequence.push(placement);
    placements.push(placement);
    sequence.push(...placeVisualCompanionsInProject(
      project,
      sequence,
      voiceCompanionClips(placement, phrase, stem.frames, undefined),
      { autoExpandLanes: true, dropOverflow: true },
    ));
  }
  const collision=placementCollision(before,sequence);
  if(collision) throw new Error(collisionMessage(collision));
  layer.keys={...layer.keys,nle_audio_tracks:stageAudioTrackKeys(tracks,existingRemovedDefaultTracks(project)),nle_meta:timelineKeys(sequence)};
  const stemSubLayer = stageLayer(project, 'v3');
  if (stemSubLayer) {
    const nextSubVisible = resolveInitialSubtitleVisibility(stemSubLayer.visible, before, {
      isUpdateExisting: false,
      isArrangement: true,
    });
    if (nextSubVisible !== stemSubLayer.visible) {
      project.layers[stemSubLayer.id] = { ...stemSubLayer, visible: nextSubVisible };
    }
  }
  const result=store.executeCommand({type:'project.replace',label:t('studio.stage.cmdReceiveStems'),payload:{project}});
  if(!result.ok) throw new Error(result.error?.hint ?? t('studio.stage.errStemImportFailed'));
  selectNleClip(placements[0]);
  if (replacedImplicitDefault || start === 0) {
    store.playheadSmp.value = start;
    void nextTick(fitTimeline);
  }
  store.pushToast(t('studio.stage.toastStemsAdded', { count: placements.length }),'success');
}

async function applyWorkspaceAudio(transfer: WorkspaceAudio) {
  const hold = holdSessionMedia();
  try {
    await commitWorkspaceAudio(transfer, hold);
  } finally {
    hold.release();
    pruneSessionMedia(store.getRestorableAssetIds());
  }
}

async function commitWorkspaceAudio(transfer: WorkspaceAudio, hold: SessionMediaHold) {
  const originalId = store.project.value.id;
  const insertionSmp = store.playheadSmp.value;
  if (transfer.stageOrigin && transfer.stageOrigin.projectId !== originalId) throw new Error(t('studio.stage.errOtherProject'));
  const accompaniment = transfer.arrangement?.accompaniment;
  const [asset, accompanimentAsset] = await Promise.all([
    importMedia(transfer.file, transfer.renderedAudio, hold),
    accompaniment ? importMedia(accompaniment.file, accompaniment.audio, hold) : undefined,
  ]);
  if (!stageMounted) return;
  if (originalId !== store.project.value.id) throw new Error(t('studio.stage.errProjectSwitched'));
  if (asset.kind !== 'audio' || !asset.duration_smp) throw new Error(t('studio.stage.errAudioOnly'));
  const current = store.project.value;
  const currentLayer = stageLayer(current, 'v0');
  if (!currentLayer) throw new Error(t('studio.stage.errMissingTimeline'));
  const layer = { ...currentLayer };
  const project: VcProject = {
    ...current, assets: { ...current.assets }, asset_order: [...current.asset_order],
    clips: { ...current.clips }, clip_order: [...current.clip_order],
    layers: { ...current.layers, [layer.id]: layer },
  };
  const origin = transfer.stageOrigin;
  const referenceClipId = origin?.referenceClipId && project.clips[origin.referenceClipId] ? origin.referenceClipId : store.activeClipId.value;
  const { sequence, replacedImplicitDefault } = prepareTransferBaseTimeline(project, referenceClipId, {
    isUpdateExisting: Boolean(origin),
    clipLengthSmp: asset.duration_smp,
  });
  const original = transfer.stageOrigin ? sequence.find(clip => clip.id === transfer.stageOrigin?.clipId) : undefined;
  if (transfer.stageOrigin && (!original || !isStageVocalTrack(original.track))) throw new Error(t('studio.stage.errOriginRemoved'));
  const availableTracks = stageAudioSettings(project);
  const hasExistingAudio = sequence.some(clip => isStageAudioTrack(clip.track));
  const length = asset.duration_smp;
  const candidateStart = original?.startSmp ?? (replacedImplicitDefault || !hasExistingAudio ? 0 : insertionSmp);
  const target = original?.track ?? pickTransferVocalTrack(
    availableTracks,
    sequence,
    candidateStart,
    length,
    transfer.stageAudioTrack,
  );
  const settings = availableTracks.find(row => row.id === target);
  const repeated = transfer.arrangement && sequence.find(clip => clip.arranged && clip.track === target && clip.assetId === asset.id);
  const existing = original ?? (repeated || undefined);
  const start = existing?.startSmp ?? candidateStart;
  const label = transfer.label || asset.path;
  if (target === 'a3' && transfer.arrangement && !transfer.clip) {
    const placement: NleClip = existing ?? { id: crypto.randomUUID(), track: target, label, arranged: true, arrangerOrigin:transfer.arrangement.origin,
      startSmp: start, endSmp: start + length, sourceStartSmp: 0, sourceLength: length, assetId: asset.id };
    if (!existing) {
      if (!project.assets[asset.id]) project.asset_order.push(asset.id);
      project.assets[asset.id] = { ...asset, role: 'studio_accompaniment' };
      const final = [...sequence, placement];
      const collision = placementCollision(sequence, final);
      if (collision) throw new Error(collisionMessage(collision));
      layer.keys = { ...layer.keys, nle_meta: timelineKeys(final) };
      const result = store.executeCommand({ type: 'project.replace', label: t('studio.stage.cmdReceive', { label }), payload: { project } });
      if (!result.ok) throw new Error(result.error?.hint ?? t('studio.stage.errWriteTimeline'));
    }
    selectNleClip(placement);
    arrangerSource.value = null;
    store.playheadSmp.value = start;
    store.pushToast(existing ? t('studio.stage.toastLocatedAcc') : t('studio.stage.toastAddedA3', { label }), 'success');
    return;
  }
  if (!isStageVocalTrack(target) || !settings) throw new Error(t('studio.stage.errTargetTrackInvalid'));
  const oldAccompaniment = existing && sequence.find(clip => clip.arrangementVoiceId === existing.id);
  if (repeated && repeated.id === existing?.id && oldAccompaniment?.assetId === accompanimentAsset?.id) {
    selectNleClip(repeated);
    arrangerSource.value = null;
    store.playheadSmp.value = repeated.startSmp;
    store.pushToast(t('studio.stage.toastLocatedArr'), 'success');
    return;
  }
  const resolvedKind: VocalSourceKind = transfer.sourceKind
    ?? inferPhraseSourceKind(transfer.clip, Boolean(transfer.m27RowsPa?.length))
    ?? (transfer.m27RowsPa?.length ? 'audio-reconstruct' : 'ipa-synth');
  asset.role = resolvedKind === 'audio-reconstruct' ? 'studio_reconstruct' : 'studio_synthesis';
  if (!project.assets[asset.id]) { project.assets[asset.id] = asset; project.asset_order.push(asset.id); }
  else { project.assets[asset.id] = asset; }
  const frames = transfer.frames?.filter(entry => Number.isFinite(entry.u) && entry.u >= 0 && entry.u <= 1 &&
    entry.params.length === 19 && entry.params.every(Number.isFinite)).sort((a, b) => a.u - b.u) ?? [];
  const media = sessionMedia.get(asset.id);
  if (media) {
    sessionMedia.set(asset.id, {
      ...media,
      sourceKind: resolvedKind,
      transferred: (frames.length || transfer.m27RowsPa?.length)
        ? { frames, rowsPa: transfer.m27RowsPa ?? [], sourceKind: resolvedKind }
        : media.transferred,
    });
  }
  const previousPhrase = existing ? stagePhrase(existing) : undefined;
  const source = transfer.clip ?? (existing && previousPhrase ? cropStagePhrase(previousPhrase, existing.sourceStartSmp, length) : undefined);
  const phrase = source ? withImportedTractFrames(source, frames) : undefined;
  if (phrase) {
    phrase.id = crypto.randomUUID();
    phrase.asset_id = asset.id;
    phrase.voice_id = settings.voiceId ?? phrase.voice_id ?? previousPhrase?.voice_id;
    for (const id of phrase.syllable_order) {
      const originals = source?.syllables[id]?.segments;
      if (!originals) continue;
      phrase.syllables[id].segments = phrase.syllables[id].segments.map(segment => {
        const original = originals.find(item => item.id === segment.id);
        return original?.params?.length === 19 ? { ...segment, params: [...original.params] } : segment;
      });
    }
    project.clips[phrase.id] = phrase;
    project.clip_order.push(phrase.id);
  }
  const placement: NleClip = existing
    ? { ...existing, arranged: transfer.arrangement ? true : existing.arranged, endSmp: start + length, assetId: asset.id, phraseId: phrase?.id, sourceKind: resolvedKind, sourceStartSmp: 0, sourceLength: length, speechMeta: transfer.speechMeta ?? existing.speechMeta }
    : { id: crypto.randomUUID(), track: target, label, arranged: transfer.arrangement ? true : undefined, assetId: asset.id, phraseId: phrase?.id, sourceKind: resolvedKind,
        startSmp: start, endSmp: start + length, sourceStartSmp: 0, sourceLength: asset.duration_smp, speechMeta: transfer.speechMeta };
  if (transfer.arrangement) {
    placement.arrangerOrigin=transfer.arrangement.origin;
    placement.arrangementInstrument = { instrument: transfer.arrangement.instrument, regions: transfer.arrangement.regions };
  }
  let final: NleClip[] = [...sequence];
  if (existing) {
    const companions = sequence.filter(clip => companionOf(clip, existing));
    final = sequence.map(clip => {
      if (clip.id === existing.id) return placement;
      if (!companions.includes(clip)) return clip;
      const timing = { startSmp: start, endSmp: start + length, sourceStartSmp: phrase?.start_smp ?? 0, sourceKind: resolvedKind, speechMeta: transfer.speechMeta ?? clip.speechMeta };
      if (clip.track === 'v3') return { ...clip, ...timing, phraseId: phrase?.id, linkedAudioId: placement.id };
      if (!frames.length && length === existing.endSmp - existing.startSmp && (clip.assetId || clip.poseFrames?.length)) {
        return { ...clip, phraseId: phrase?.id, linkedAudioId: placement.id, sourceKind: resolvedKind };
      }
      return { ...clip, ...timing, assetId: undefined, linkedAudioId: placement.id, phraseId: phrase?.id,
        poseFrames: frames.length ? frames : undefined, m27RowsPa: transfer.m27RowsPa, sourceLength: length };
    });
    const newCompanions = voiceCompanionClips(placement, phrase, frames, transfer.m27RowsPa);
    final.push(...placeVisualCompanionsInProject(
      project,
      sequence,
      newCompanions.filter(clip => !companions.some(old => old.track === clip.track)),
      { autoExpandLanes: true, dropOverflow: true },
    ));
  } else {
    final.push(placement);
    final.push(...placeVisualCompanionsInProject(
      project,
      sequence,
      voiceCompanionClips(placement, phrase, frames, transfer.m27RowsPa),
      { autoExpandLanes: true, dropOverflow: true },
    ));
  }
  if (transfer.arrangement && oldAccompaniment) final = final.filter(clip => clip.id !== oldAccompaniment.id);
  if (accompaniment && accompanimentAsset?.duration_smp) {
    if (!project.assets[accompanimentAsset.id]) project.asset_order.push(accompanimentAsset.id);
    project.assets[accompanimentAsset.id] = { ...accompanimentAsset, role: 'studio_accompaniment' };
    final.push({
      id: oldAccompaniment?.id ?? crypto.randomUUID(),
      track: 'a3', label: accompaniment.label, assetId: accompanimentAsset.id, arrangementVoiceId: placement.id,
      startSmp: start, endSmp: start + accompanimentAsset.duration_smp, sourceStartSmp: 0, sourceLength: accompanimentAsset.duration_smp,
    });
  }
  const collision = placementCollision(sequence, final);
  if (collision) throw new Error(collisionMessage(collision));
  layer.keys = { ...layer.keys, nle_meta: timelineKeys(final) };
  let autoHidSubtitles = false;
  const subtitleLayer = stageLayer(project, 'v3');
  if (subtitleLayer) {
    const nextSubVisible = resolveInitialSubtitleVisibility(subtitleLayer.visible, sequence, {
      isUpdateExisting: Boolean(existing),
      hideSubtitlesByDefault: transfer.hideSubtitlesByDefault,
      isArrangement: Boolean(transfer.arrangement),
    });
    if (nextSubVisible !== subtitleLayer.visible) {
      project.layers[subtitleLayer.id] = { ...subtitleLayer, visible: nextSubVisible };
      autoHidSubtitles = !nextSubVisible;
    }
  }
  const result = store.executeCommand({ type: 'project.replace', label: existing ? t('studio.stage.cmdUpdateOrigVoice', { label }) : t('studio.stage.cmdReceive', { label }), payload: { project } });
  if (!result.ok) throw new Error(result.error?.hint ?? t('studio.stage.errWriteTimeline'));
  if (origin?.referenceClipId && project.clips[origin.referenceClipId]) store.activeClipId.value = origin.referenceClipId;
  if (origin?.referenceVoiceId && project.voices[origin.referenceVoiceId]) store.activeVoiceId.value = origin.referenceVoiceId;
  selectNleClip(placement);
  if (transfer.arrangement) arrangerSource.value = null;
  if (existing || transfer.arrangement || replacedImplicitDefault || !hasExistingAudio) {
    store.playheadSmp.value = start;
  }
  if (replacedImplicitDefault || !hasExistingAudio) {
    void nextTick(fitTimeline);
  }
  store.pushToast(accompaniment ? t('studio.stage.toastImportedAll') :
    existing ? t('studio.stage.toastUpdatedVoice') :
    autoHidSubtitles ? t('studio.stage.toastAddedAutoHideSub', { target: target.toUpperCase(), label }) :
    t('studio.stage.toastAddedTrack', { target: target.toUpperCase(), label }), 'success');
  if (transfer.stageAutoplay) {
    await nextTick();
    if (store.project.value.id !== originalId || store.activeWorkspace.value !== 'studio' || store.studioTab.value !== 'stage' ||
      !nleClips.value.some(clip => clip.id === placement.id) || transportRunning.value || transportBusy.value) return;
    void toggleStagePlay(placement);
  }
}
function stagePhrase(clip: NleClip) {
  return getStagePhrase(store.project.value, store.activeClipId.value, clip);
}
function stageSyllables(clip: NleClip): Syllable[] {
  const phrase = stagePhrase(clip);
  return phrase?.syllable_order.map((id) => phrase.syllables[id]).filter(Boolean) ?? [];
}
function placeVisualCompanions(project: VcProject, sequence: readonly NleClip[], companions: NleClip[]) {
  return placeVisualCompanionsInProject(project, sequence, companions);
}
function makeMediaClip(asset: StudioAssetItem, at: number, target?: StageTargetId): NleClip {
  const validTarget = audioTrackSettings.value.some(t => t.id === assetAudioTarget.value)
    ? assetAudioTarget.value
    : (audioTrackSettings.value.find(t => isStageVocalTrack(t.id))?.id ?? 'a1');
  const track = target ?? (asset.kind === 'sprite' ? 'v2' : asset.kind === 'audio' ? validTarget : 'v0');
  return {
    id: crypto.randomUUID(),
    track,
    label: asset.name,
    assetId: asset.id,
    phraseId: Object.values(store.project.value.clips).find(c => c.asset_id === asset.id)?.id,
    sourceKind: isStageVocalTrack(track) ? asset.sourceKind : undefined,
    startSmp: at,
    endSmp: at + (asset.durationSmp ?? Math.max(SAMPLE_RATE_HZ, store.durationSmp.value)),
    sourceStartSmp: 0,
  };
}
async function saveVoiceTransfer(transfer: VoiceTransferResult) {
  const asset = await importMedia(transfer.file);
  asset.role = 'studio_reconstruct';
  const project: VcProject = JSON.parse(JSON.stringify(store.project.value));
  if (!project.assets[asset.id]) project.asset_order.push(asset.id);
  project.assets[asset.id] = asset;
  if (transfer.clip && !Object.values(project.clips).some(clip => clip.asset_id === asset.id)) {
    const phrase = withImportedTractFrames(transfer.clip, transfer.frames ?? []);
    phrase.asset_id = asset.id;
    project.clips[phrase.id] = phrase;
    project.clip_order.push(phrase.id);
  }
  const result = store.executeCommand({ type: 'project.replace', label: t('studio.stage.cmdSaveTransferAsset'), payload: { project } });
  if (!result.ok) throw new Error(result.error?.hint ?? t('studio.stage.errSaveNewAsset'));
  const media = sessionMedia.get(asset.id);
  if (media) {
    sessionMedia.set(asset.id, {
      ...media,
      sourceKind: 'audio-reconstruct',
      transferred: { frames: transfer.frames ?? [], rowsPa: transfer.rowsPa, sourceKind: 'audio-reconstruct' },
    });
  }
  focusedAssetId.value = asset.id;
  store.pushToast(t('studio.stage.toastSavedAsset', { path: asset.path }), 'success');
}
async function replaceVoiceTransfer(transfer: VoiceTransferResult, target: TransferChoice) {
  const reference = target.stageClip;
  const clip = nleClips.value.find(item => item.id === target.id);
  if (!reference || reference.projectId !== store.project.value.id || !clip || !isStageVocalTrack(clip.track) ||
      clip.assetId !== reference.assetId || clip.sourceStartSmp !== target.startSmp || clip.endSmp - clip.startSmp !== reference.lengthSmp) {
    throw new Error(t('studio.stage.errTargetChanged'));
  }
  stopTransport();
  await applyWorkspaceAudio({
    ...transfer, m27RowsPa: transfer.rowsPa,
    stageOrigin: { projectId: reference.projectId, clipId: clip.id },
  });
}
function appendAsset(asset: StudioAssetItem, at = nleClips.value.length === 0 ? 0 : store.playheadSmp.value, target?: StageTargetId, visualLane = 0) {
  if (asset.kind === 'jianpu') return;
  if (!stageLayer(store.project.value, 'v0')) { store.pushToast(t('studio.stage.toastMissingV0'), 'warning'); return; }
  const clip = makeMediaClip(asset, at, target);
  if (visualLane && isStageVisualTrack(clip.track)) clip.visualLane = visualLane;
  const phrase = stagePhrase(clip);
  const transferred = sessionMedia.get(asset.id)?.transferred;
  const companions = placeVisualCompanions(store.project.value, nleClips.value,
    voiceCompanionClips(clip, phrase, transferred?.frames, transferred?.rowsPa));
  const next = [...nleClips.value, clip, ...companions];
  if (!canPlaceTimeline(next)) return false;
  nleClips.value = next;
  selectNleClip(clip);
  syncNleUndoCheckpoint(t('studio.stage.cmdInsertAsset', { name: asset.name }));
  return true;
}
async function ingestStudioFiles(files: FileList | File[]) {
  const batch=Array.from(files);
  const importedIds: string[] = [];
  if (projectLoading.value) return importedIds;
  const grids=batch.filter(f=>f.name.toLowerCase().endsWith('.textgrid'));
  const originalFocus=focusedAssetId.value;
  const priority = (file:File) => /\.vcproj$/i.test(file.name) ? 0 : /\.ptb-duet$/i.test(file.name) ? 1 : 2;
  for (const file of batch.filter(f=>!grids.includes(f)).sort((a,b)=>priority(a)-priority(b))) {
    try {
      if (file.name.toLowerCase().endsWith('.ptb-duet')) {
        stopTransport();
        projectLoading.value = true;
        try {
          const imported = await importLegacyDuet(file);
          if (store.project.value.id === imported.project.id) {
            nleClips.value = readTimeline(store.project.value,store.activeClipId.value);
            store.pushToast(t('studio.stage.toastRelinkedDuet'),'success');
          } else {
            const result = store.executeCommand({ type: 'project.replace', label: t('studio.stage.cmdImportFile', { name: file.name }), payload: { project: imported.project } });
            if (!result.ok) throw new Error(result.error?.hint ?? t('studio.stage.errImportDuet'));
            store.activeClipId.value = imported.project.clip_order[0];
            store.activeVoiceId.value = imported.project.voice_order[0];
            store.playheadSmp.value = 0;
            nleClips.value = imported.timeline;
            chooseTrack('v1');
            await nextTick();
            fitTimeline();
            store.pushToast(t('studio.stage.toastImportedDuet', { name: file.name }),'success');
          }
        } finally { projectLoading.value = false; }
        continue;
      }
      if (file.name.toLowerCase().endsWith('.vcproj')) {
        stopTransport();
        store.importProjectJson(await file.text());
        continue;
      }
      const hold = holdSessionMedia();
      try {
        const item = await importMedia(file, undefined, hold);
        const project: VcProject = JSON.parse(JSON.stringify(store.project.value));
        const known = Boolean(project.assets[item.id]);
        project.assets[item.id] = item;
        if (!known) project.asset_order.push(item.id);
        const labeled = item.kind === 'score' ? applyDuetScorebook(project,nleClips.value,sessionMedia.get(item.id)?.content ?? '') : 0;
        if (!known || labeled) {
          const result = store.executeCommand({ type: 'project.replace', label: t('studio.stage.cmdImportFile', { name: file.name }), payload: { project } });
          if (!result.ok) throw new Error(result.error?.hint ?? t('studio.stage.errAddAssetToProject'));
        }
        importedIds.push(item.id);
        focusedAssetId.value = item.id;
        store.pushToast((known ? t('studio.stage.toastLinkedFile', { name: file.name }) : t('studio.stage.toastImportedFile', { name: file.name })) + (labeled ? t('studio.stage.toastWithOrigScore', { count: labeled }) : ''), 'success');
      } finally { hold.release(); }
    } catch (e) { store.pushToast(file.name + ' · ' + (e instanceof Error ? e.message : t('studio.stage.readFailed')), 'warning'); }
  }
  for(const gridFile of grids){
    try{
      const project:VcProject=JSON.parse(JSON.stringify(store.project.value));
      const stem=gridFile.name.replace(/\.textgrid$/i,'').toLowerCase();
      const matching=Object.values(project.assets).filter(a=>a.kind==='audio'&&a.path.split(/[\\/]/).pop()?.replace(/\.[^.]+$/,'').toLowerCase()===stem);
      const selected=originalFocus?project.assets[originalFocus]:undefined;
      const asset=matching.length===1?matching[0]:grids.length===1&&selected?.kind==='audio'?selected:undefined;
      if(!asset?.duration_smp)throw new Error(t('studio.stage.errSelectAudioForTg'));
      const previous=Object.values(project.clips).find(c=>c.asset_id===asset.id);
      const clip=clipFromTextGrid(await readTextGridFile(gridFile),asset.duration_smp,previous?.id??crypto.randomUUID(),store.activeVoiceId.value);
      if(!clip)throw new Error(t('studio.stage.errNoIntervals'));
      clip.asset_id=asset.id;clip.source={lyrics:clip.syllable_order.map(id=>clip.syllables[id].text).join('')};
      project.clips[clip.id]=clip;if(!previous)project.clip_order.push(clip.id);
      const layer=stageLayer(project,'v0');
      if(layer){const seq=readTimeline(project,store.activeClipId.value);for(const c of seq)if(c.assetId===asset.id)c.phraseId=clip.id;layer.keys={...layer.keys,nle_meta:timelineKeys(seq)};}
      const result=store.executeCommand({type:'project.replace',label:t('studio.stage.cmdLinkTg', { name: gridFile.name }),payload:{project}});
      if(!result.ok)throw new Error(result.error?.hint??t('studio.stage.errProjectRejectedAnn'));
      focusedAssetId.value=asset.id;
      pendingPianoPitch.value = null;
      focusedPhraseSource.value=clip.id;
      store.pushToast(t('studio.stage.toastLinkedTg', { name: gridFile.name, count: clip.syllable_order.length }),'success');
    }catch(e){store.pushToast(String(e),'warning');}
  }
  if (fileInputRef.value) fileInputRef.value.value = '';
  return importedIds;
}
const denoiseBusy=ref(false);
async function denoiseAsset(){
 const asset=focusedAsset.value;if(!asset||!['audio','video'].includes(asset.kind)||denoiseBusy.value)return;
 const url=sessionMedia.get(asset.id)?.url||mediaUrl(store.project.value.assets[asset.id]);
 if(!url){store.pushToast(t('studio.stage.toastRelinkRecording'),'warning');return;}
 denoiseBusy.value=true;
 try {
   const response=await fetch(url);
   if(!response.ok) throw new Error(t('studio.stage.errReadSourceAsset'));
   const blob=await response.blob();
   let source=new File([blob],asset.name,{type:blob.type});
   if(asset.kind==='video') {
     const decoded=await decodeAudioBlob(blob, { sampleRate: 48000, filename: asset.name }).catch(() => { throw new Error(t('studio.stage.errNoVideoAudio')); });
     source=audioBufferFile(decoded,`${asset.name.replace(/\.[^.]+$/,'')} · ${t('studio.stage.audioTrackFileSuffix')}.wav`);
   }
   await ingestStudioFiles([await denoiseFile(source)]);
 }
 catch(e){store.pushToast(String(e),'warning');}finally{denoiseBusy.value=false;}
}
async function replaceBackground(file: File) {
  const [id] = await ingestStudioFiles([file]);
  const asset = assets.value.find(item => item.id === id);
  if (asset?.kind === 'video' && asset.name === file.name) appendAsset(asset);
  if (videoInputRef.value) videoInputRef.value.value = '';
}
function onAssetClick(asset: StudioAssetItem) {
 focusedAssetId.value=asset.id;
 if(asset.kind==='audio') {
   pendingPianoPitch.value = null;
   focusedPhraseSource.value=Object.values(store.project.value.clips).find(c=>c.asset_id===asset.id)?.id??null;
   const media = sessionMedia.get(asset.id);
   if (media?.audio && !media.url) {
     sessionMedia.set(asset.id, { ...media, url: URL.createObjectURL(audioBufferFile(media.audio, asset.name + '.wav')) });
   }
 }
}

function locateAssetUsage(assetId: string): void {
  const matches = nleClips.value.filter(clip => clip.assetId === assetId);
  if (!matches.length) {
    store.pushToast(t('studio.stage.toastAssetUnused'), 'info', 1800);
    return;
  }
  const curIdx = matches.findIndex(c => c.id === selectedNleClipId.value);
  const nextClip = matches[(curIdx + 1) % matches.length] ?? matches[0];
  selectNleClip(nextClip);
  if (store.playheadSmp.value < nextClip.startSmp || store.playheadSmp.value >= nextClip.endSmp) {
    store.playheadSmp.value = nextClip.startSmp;
  }
  const scrollEl = timelineScroll.value;
  if (scrollEl) {
    const px = smpToNleX(nextClip.startSmp);
    const visibleW = Math.max(160, scrollEl.clientWidth - TRACK_HDR_W);
    if (px < scrollEl.scrollLeft || px > scrollEl.scrollLeft + visibleW - 60) {
      scrollEl.scrollLeft = Math.max(0, px - visibleW * 0.25);
    }
  }
  store.pushToast(t('studio.stage.toastLocatedAsset', { track: nextClip.track.toUpperCase(), label: nextClip.label, count: matches.length }), 'info', 2000);
}

function removeSelectedAsset(): void {
  const asset = focusedAsset.value;
  if (!asset || projectLoading.value) return;
  const current = store.project.value;
  const usedCount = assetUseCounts.value.get(asset.id) ?? 0;
  if (usedCount > 0) {
    locateAssetUsage(asset.id);
    store.pushToast(t('studio.stage.toastAssetInUse', { count: usedCount }), 'info', 3000);
    return;
  }
  if (Object.values(current.clips).some(clip => clip.asset_id === asset.id) ||
      Object.values(current.layers).some(layer => layer.asset_id === asset.id)) {
    store.pushToast(t('studio.stage.toastAssetLinked'), 'info');
    return;
  }

  const nextAssets = { ...current.assets };
  delete nextAssets[asset.id];
  const project = { ...current, assets: nextAssets, asset_order: current.asset_order.filter(id => id !== asset.id) };
  const result = store.executeCommand({ type: 'project.replace', label: t('studio.stage.cmdDeleteAsset', { name: asset.name }), payload: { project } });
  if (!result.ok) return;
  focusedAssetId.value = null;
  store.pushToast(t('studio.stage.toastDeletedAsset', { name: asset.name }), 'success');
}

async function dropOnTrack(track: StageTargetId, event: DragEvent, lane = 0) {
  const rect = (event.currentTarget as HTMLElement).getBoundingClientRect();
  let start = nleXToSmp((event.clientX - rect.left) / getCurrentPageScale());
  const asset = assets.value.find(item => item.id === event.dataTransfer?.getData('application/x-vocalcut-media'));
  const allowed = (kind: StudioAssetKind) => kind === 'audio' ? isStageAudioTrack(track) :
    kind === 'sprite' ? track === 'v2' : kind === 'video' && track === 'v0';
  if (asset) {
    if (!allowed(asset.kind)) { store.pushToast(t('studio.stage.toastDropMatchTrack'), 'info'); return; }
    appendAsset(asset, start, track, lane);
    return;
  }
  const files = Array.from(event.dataTransfer?.files ?? []);
  const dirFile = droppedDirectoryFile(event.dataTransfer);
  if (dirFile) {
    try { files.push(await dirFile.file()); }
    catch { store.pushToast(t('studio.stage.dirReadFailed'), 'warning'); return; }
  }
  for (const file of files) {
    const kind = /\.(wav|mp3|ogg|flac|m4a)$/iu.test(file.name) ? 'audio' :
      /\.(png|gif|jpe?g|webp)$/iu.test(file.name) ? 'sprite' : /\.(mp4|webm|mov)$/iu.test(file.name) ? 'video' : null;
    if (!kind || !allowed(kind)) { store.pushToast(t('studio.stage.toastFileDropMatchTrack', { name: file.name }), 'info'); continue; }
    focusedAssetId.value = null;
    const [id] = await ingestStudioFiles([file]);
    const imported = assets.value.find(item => item.id === id);
    if (!imported || imported.kind !== kind) continue;
    if (appendAsset(imported, start, track, lane)) start += imported.durationSmp ?? SAMPLE_RATE_HZ;
  }
}

const visualTrackOptions = computed(() => {
  void currentLocale.value;
  return VISUAL_TRACKS
    .filter(track => stageLayer(store.project.value, track.id) && stageVisualLaneCount(store.project.value, track.id) < MAX_VISUAL_LANES)
    .map(track => ({ value: track.id, label: track.name }));
});
const visualTimelineTracks = computed(() => {
  void currentLocale.value;
  return VISUAL_TRACKS.flatMap(track => {
    const count = stageVisualLaneCount(store.project.value, track.id);
    return Array.from({ length: count }, (_, i) => {
      const lane = count - i - 1;
      return { ...track, lane, key: track.id + '/' + lane, name: lane ? track.name + ' ' + (lane + 1) : track.name };
    });
  });
});

function addVisualTrack(kind: string | number) {
  if (typeof kind !== 'string' || !isStageVisualTrack(kind)) return;
  const layer = stageLayer(store.project.value, kind);
  const count = stageVisualLaneCount(store.project.value, kind);
  if (!layer || count >= MAX_VISUAL_LANES) return;
  const name = VISUAL_TRACKS.find(track => track.id === kind)!.name;
  const result = store.executeCommand({ type: 'visual.set_keys', label: t('studio.stage.cmdAddVisualTrack', { name }),
    payload: { layer_id: layer.id, keys: { nle_lanes: [{ t_smp: 0, frame: String(count + 1) }] } } });
  if (result.ok) chooseTrack(kind, count);
}

function removeVisualTrackLane(id: StageVisualTrack, lane: number): void {
  if (lane <= 0) return;
  stopTransport();
  const project: VcProject = JSON.parse(JSON.stringify(store.project.value));
  const removed = removeVisualLaneFromProject(project, nleClips.value, id, lane);
  if (!removed) return;
  const { nextClips, removedCount } = removed;
  const res = store.executeCommand({
    type: 'project.replace',
    label: t('studio.stage.cmdDeleteSubLane', { id: id.toUpperCase(), lane: lane + 1 }),
    payload: { project },
  });
  if (!res.ok) return;
  nleClips.value = nextClips;
  if (selectedStageTarget.value === id && selectedVisualLane.value >= lane) {
    chooseTrack(id, Math.max(0, lane - 1));
  }
  store.pushToast(
    removedCount > 0
      ? t('studio.stage.toastDeletedSubLaneWithClips', { id: id.toUpperCase(), lane: lane + 1, count: removedCount })
      : t('studio.stage.toastDeletedSubLane', { id: id.toUpperCase(), lane: lane + 1 }),
    'info',
    2200,
  );
}

const duetProject = computed(() => store.project.value.id.startsWith('duet_'));
const audioTrackSettings = computed(() => stageAudioSettings(store.project.value));
const stageVocalTracks = computed(() => audioTrackSettings.value.filter(row => isStageVocalTrack(row.id)));
const audioTrackLabel = (row: StageAudioTrackSettings) => row.id.toUpperCase() + ' ' + row.name;
const audioTrackOptions = computed(() => audioTrackSettings.value.map(row => ({ value: row.id, label: audioTrackLabel(row) })));
const AUDIO_TRACKS = computed(() =>
  audioTrackSettings.value.map(row => ({
    id: row.id,
    name: audioTrackLabel(row),
    tag: isStageVocalTrack(row.id) ? t('studio.stage.tagVocal') : t('studio.stage.tagMusic'),
    colorVar: row.id === 'a3' ? 'var(--muted)' : ['var(--success)', 'var(--teal)', 'var(--violet)', 'var(--accent)'][(Number(row.id.slice(1)) - 1) % 4],
    tip: row.id === 'a3' ? t('studio.stage.tipA3') : t('studio.stage.tipVocal'),
    settings: row,
  })),
);
const NLE_TRACKS = computed(() => {
  void currentLocale.value;
  return [
    ...VISUAL_TRACKS,
    ...AUDIO_TRACKS.value,
  ];
});

function isVisualTrackVisible(id: StageVisualTrack, lane = 0): boolean {
  const layerVisible = id === 'v0' ? v0Video.value.visible
    : id === 'v1' ? v1Tract.value.visible
    : id === 'v2' ? v2Sprite.value.visible
    : v3Sub.value.visible;
  if (!layerVisible) return false;
  if (lane > 0) return !hiddenVisualLanes.value[id].has(lane);
  return true;
}

function toggleVisualTrackVisible(id: StageVisualTrack, lane = 0): void {
  if (lane > 0) {
    const layer = stageLayer(store.project.value, id);
    if (!layer) return;
    const next = new Set(hiddenVisualLanes.value[id]);
    const nowHidden = !next.has(lane);
    if (nowHidden) next.add(lane);
    else next.delete(lane);
    hiddenVisualLanes.value = { ...hiddenVisualLanes.value, [id]: next };
    store.executeCommand({
      type: 'visual.set_keys',
      label: t('studio.stage.cmdToggleSubLaneVis', { action: nowHidden ? t('studio.stage.actionHide') : t('studio.stage.actionShow'), id: id.toUpperCase(), lane: lane + 1 }),
      payload: {
        layer_id: layer.id,
        keys: { nle_hidden_lanes: visualLaneHiddenKeys(next) },
      },
    });
    return;
  }
  if (id === 'v0') {
    v0Video.value.visible = !v0Video.value.visible;
    commitBackground();
    return;
  }
  const actor = getStageActor(id);
  actor.visible = !actor.visible;
  commitLayerVisibility(id);
}

function existingRemovedDefaultTracks(project: VcProject): StageAudioTrack[] {
  const activeIds = new Set(stageAudioSettings(project).map(t => t.id));
  return !activeIds.has('a2') && !project.id.startsWith('duet_') ? ['a2'] : [];
}

function configureStageTrack(id: StageAudioTrack, patch: Partial<StageAudioTrackSettings>, speaker?: VcProject['voices'][string]['speaker']) {
  const project: VcProject = JSON.parse(JSON.stringify(store.project.value));
  const layer = stageLayer(project, 'v0');
  if (!layer) return false;
  const tracks = stageAudioSettings(project);
  let track = tracks.find(item => item.id === id);
  if (!track) {
    const defaultLabel = id === 'a2' ? t('studio.nle.voiceNumber', { n: 2 }) : t('studio.nle.voiceNumber', { n: tracks.filter(row => isStageVocalTrack(row.id)).length + 1 });
    track = { id, name: defaultLabel, gain: 1, muted: false, solo: false };
    tracks.push(track);
  }
  Object.assign(track, patch);
  if (speaker && isStageVocalTrack(id)) {
    const original = project.voices[track.voiceId ?? ''] ?? project.voices[store.activeVoiceId.value] ?? project.voices[project.voice_order[0]];
    if (!original) return false;
    const voiceId = track.voiceId ?? 'studio_voice_' + crypto.randomUUID();
    project.voices[voiceId] = { ...original, id: voiceId, speaker, dimension: speaker.endsWith('-2D') ? '2d' : '3d' };
    if (!project.voice_order.includes(voiceId)) project.voice_order.push(voiceId);
    track.voiceId = voiceId;
  }
  const removedIds = existingRemovedDefaultTracks(project).filter(rid => rid !== id);
  layer.keys = { ...layer.keys, nle_audio_tracks: stageAudioTrackKeys(tracks, removedIds) };
  const result = store.executeCommand({ type: 'project.replace', label: t('studio.stage.cmdAdjustAudioTrack', { label: audioTrackLabel(track) }), payload: { project } });
  return result.ok;
}

function addStageVoice() {
  const candidateIds: StageAudioTrack[] = ['a2', 'a4', 'a5', 'a6', 'a7', 'a8', 'a9', 'a10', 'a11', 'a12'];
  const available = candidateIds.find(id => !audioTrackSettings.value.some(row => row.id === id));
  if (!available || !isStageVocalTrack(available)) { store.pushToast(t('studio.stage.toastMaxVocalTracks'), 'info'); return; }
  if (configureStageTrack(available, {}, 'JD2')) {
    chooseTrack(available);
    assetAudioTarget.value = available;
    nextTick(() => document.querySelector(`[data-track="${available}"]`)?.scrollIntoView({ block: 'nearest', inline: 'nearest' }));
  }
}

function removeStageVoiceTrack(id: StageAudioTrack) {
  if (!canRemoveStageAudioTrack(store.project.value, id, audioTrackSettings.value)) {
    store.pushToast(t('studio.stage.toastBaseTracksLocked'), 'info');
    return;
  }
  stopTransport();
  const project: VcProject = JSON.parse(JSON.stringify(store.project.value));
  const layer = stageLayer(project, 'v0');
  if (!layer) return;
  const currentTracks = stageAudioSettings(project);
  const removedTrack = currentTracks.find(t => t.id === id);
  const nextTracks = currentTracks.filter(t => t.id !== id);
  const removedDefaults: StageAudioTrack[] = [
    ...existingRemovedDefaultTracks(project),
    ...(id === 'a2' ? (['a2'] as const) : []),
  ];
  const removedAudioClips = nleClips.value.filter(c => c.track === id);
  const remainingClips = nleClips.value.filter(
    c => c.track !== id && !removedAudioClips.some(rc => companionOf(c, rc)),
  );
  layer.keys = {
    ...layer.keys,
    nle_audio_tracks: stageAudioTrackKeys(nextTracks, removedDefaults),
    nle_meta: timelineKeys(remainingClips),
  };
  const result = store.executeCommand({
    type: 'project.replace',
    label: t('studio.stage.cmdDeleteVocalTrack', { label: removedTrack ? audioTrackLabel(removedTrack) : id.toUpperCase() }),
    payload: { project },
  });
  if (result.ok) {
    if (selectedStageTarget.value === id) chooseTrack('a1');
    if (assetAudioTarget.value === id) assetAudioTarget.value = 'a1';
    store.pushToast(t('studio.stage.toastDeletedTrack', { id: id.toUpperCase() }), 'info', 2200);
  }
}

function voiceForStageClip(clip: NleClip) {
  const id = audioTrackSettings.value.find(row => row.id === clip.track)?.voiceId ?? stagePhrase(clip)?.voice_id;
  return id ? store.project.value.voices[id] : undefined;
}

const nleClips = ref<NleClip[]>(readTimeline(store.project.value, store.activeClipId.value));
const voiceTransferChoices = computed<TransferChoice[]>(() => {
  const choices: TransferChoice[] = [];
  for (const item of nleClips.value) {
    if (!isStageVocalTrack(item.track) && item.track !== 'v1') continue;
    const media = item.assetId ? sessionMedia.get(item.assetId) : undefined;
    const audio = isStageVocalTrack(item.track) ? media?.audio : undefined;
    const phrase = stagePhrase(item);
    if (!audio && !phrase && !item.poseFrames?.length) continue;
    const durationSmp = Math.min(item.endSmp - item.startSmp, audio ? audio.length - item.sourceStartSmp : Infinity);
    if (durationSmp < 1920) continue;
    const stageClip = isStageVocalTrack(item.track) ? {
      projectId: store.project.value.id, assetId: item.assetId, lengthSmp: item.endSmp - item.startSmp,
    } : undefined;
    choices.push({ id: item.id, label: `${item.track.toUpperCase()} · ${item.label}`, startSmp: item.sourceStartSmp, durationSmp,
      audio, phrase, stageClip, poseFrames: item.poseFrames, poseLength: item.sourceLength,
      rowsPa: item.m27RowsPa ?? media?.transferred?.rowsPa });
  }
  for (const asset of assets.value) {
    if (asset.kind !== 'audio') continue;
    const media = sessionMedia.get(asset.id);
    if (!media?.audio || media.audio.length < 1920) continue;
    choices.push({ id: asset.id, label: asset.name, startSmp: 0, durationSmp: media.audio.length, audio: media.audio,
      phrase: Object.values(store.project.value.clips).find(clip => clip.asset_id === asset.id), rowsPa: media.transferred?.rowsPa });
  }
  return choices;
});
const selectedNleClipId = ref<string | null>(nleClips.value.find(clip => clip.track === 'v1')?.id ?? null);
const clipboardClip = ref<NleClip | null>(null);
const clipboardCompanions = ref<NleClip[]>([]);
const nleZoom = ref(1.0);
const nlePxPerSec = computed(() => 155 * nleZoom.value);
const timelineScroll = ref<HTMLElement | null>(null);
const timelineViewport = shallowRef({ left: 0, width: 1600 });
let timelineViewportRaf = 0;
const timelineResizeObserver = new ResizeObserver(updateTimelineViewport);
function updateTimelineViewport() {
  if (timelineViewportRaf) return;
  timelineViewportRaf = requestAnimationFrame(() => {
    timelineViewportRaf = 0;
    const el = timelineScroll.value;
    if (el) timelineViewport.value = { left: el.scrollLeft, width: Math.max(200, el.clientWidth - TRACK_HDR_W) };
  });
}

const visibleTimeline = computed(() => {
  const { left, width } = timelineViewport.value;
  return { start: nleXToSmp(left - 200), end: nleXToSmp(left + width + 200) };
});

function timeIndex<T>(items: readonly T[], sample: number, timeOf: (item: T) => number) {
  let lo = 0, hi = items.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (timeOf(items[mid]) < sample) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

interface TractMarker { t: number; label: string; dense: boolean }
const tractMarkerIndex = computed(() => {
  const result = new Map<string, { frames: TractMarker[]; phones: TractMarker[] }>();
  const sharedFrames = new Map<NonNullable<NleClip['poseFrames']>, Map<string, TractMarker[]>>();
  const phonesByPhrase = new Map<Clip, TractMarker[]>();
  for (const clip of nleClips.value.filter((item) => item.track === 'v1')) {
    const source = stagePhrase(clip);
    const sourceOrigin = source?.start_smp ?? 0;
    const sourceLength = clip.sourceLength ?? (source ? source.end_smp - source.start_smp : clip.endSmp - clip.startSmp);
    let frames: TractMarker[] = [];
    if (clip.poseFrames?.length) {
      const ranges = sharedFrames.get(clip.poseFrames) ?? new Map<string, TractMarker[]>();
      const range = sourceOrigin + ':' + sourceLength;
      const cached = ranges.get(range);
      frames = cached ?? clip.poseFrames.map((frame, index) => ({
        t: sourceOrigin + Math.round(frame.u * sourceLength), label: t('studio.stage.tractFrameLabel', { index: index + 1 }), dense: true,
      })).sort((a, b) => a.t - b.t);
      if (!cached) {
        ranges.set(range, frames);
        sharedFrames.set(clip.poseFrames, ranges);
      }
    }
    let phones: TractMarker[] = [];
    if (source) {
      const cached = phonesByPhrase.get(source);
      phones = cached ?? source.syllable_order.flatMap(id => (source.syllables[id]?.segments ?? []).map(phone => ({
        t: Math.floor((phone.start_smp + phone.end_smp) / 2), label: phone.ipa, dense: false,
      }))).sort((a, b) => a.t - b.t);
      if (!cached) phonesByPhrase.set(source, phones);
    }
    result.set(clip.id, { frames, phones });
  }
  return result;
});

function visibleSourceRange(clip: NleClip) {
  const start = Math.max(clip.startSmp, visibleTimeline.value.start);
  const end = Math.min(clip.endSmp, visibleTimeline.value.end);
  return { start: clip.sourceStartSmp + start - clip.startSmp, end: clip.sourceStartSmp + end - clip.startSmp };
}

const v1Markers = computed(() => {
  const result = new Map<string, TractMarker[]>();
  const step = Math.max(1, Math.ceil(9 * SAMPLE_RATE_HZ / nlePxPerSec.value));
  const timeOf = (marker: TractMarker) => marker.t;
  for (const clip of nleClips.value) {
    const index = tractMarkerIndex.value.get(clip.id);
    if (!index) continue;
    const { start, end } = visibleSourceRange(clip);
    if (end <= start) continue;
    const markers: TractMarker[] = [];
    for (let i = timeIndex(index.phones, start, timeOf), next = start; i < index.phones.length; i++) {
      const marker = index.phones[i];
      if (marker.t >= end) break;
      if (marker.t < next) continue;
      markers.push(marker);
      next = marker.t + step;
    }
    for (let i = timeIndex(index.frames, start, timeOf); i < index.frames.length;) {
      const marker = index.frames[i];
      if (marker.t >= end) break;
      const phone = timeIndex(markers, marker.t, timeOf);
      if ((markers[phone]?.t ?? Infinity) - marker.t >= step && marker.t - (markers[phone - 1]?.t ?? -Infinity) >= step) {
        markers.splice(phone, 0, marker);
      }
      i = timeIndex(index.frames, marker.t + step, timeOf);
    }
    result.set(clip.id, markers);
  }
  return result;
});

const timelineSyllables = computed(() => {
  const result = new Map<string, Syllable[]>();
  const timeOf = (item: Syllable) => item.start_smp;
  const step = Math.ceil(18 * SAMPLE_RATE_HZ / nlePxPerSec.value);
  for (const clip of nleClips.value) {
    if (clip.track !== 'v3' && !isStageVocalTrack(clip.track)) continue;
    const { start, end } = visibleSourceRange(clip);
    if (end <= start) continue;
    const source = stageSyllables(clip);
    const visible: Syllable[] = [];
    for (let i = timeIndex(source, start, timeOf), next = start; i < source.length; i++) {
      const syllable = source[i];
      if (syllable.start_smp >= end) break;
      if (syllable.start_smp < next) continue;
      visible.push(syllable);
      next = syllable.start_smp + step;
    }
    result.set(clip.id, visible);
  }
  return result;
});
const nleTotalSec = computed(() => {
  let maxSmp: number = SAMPLE_RATE_HZ;
  for (const c of nleClips.value) if (c.endSmp > maxSmp) maxSmp = c.endSmp;
  for (const trackId of ['v1', 'v2', 'v3'] as const) {
    for (const kf of layerKeyframes.value[trackId]) {
      if (kf.t_smp + msToSamples(500) > maxSmp) maxSmp = kf.t_smp + msToSamples(500);
    }
  }
  for (const list of Object.values(subLaneKeyframes.value)) {
    for (const kf of list) {
      if (kf.t_smp + msToSamples(500) > maxSmp) maxSmp = kf.t_smp + msToSamples(500);
    }
  }
  return maxSmp / SAMPLE_RATE_HZ;
});
const nleCanvasWidth = computed(() => computeNleCanvasWidth(nleTotalSec.value, nlePxPerSec.value, timelineViewport.value.width));
const tickSeconds = computed(() => {
  const spanSec = Math.max(nleTotalSec.value, nleCanvasWidth.value / Math.max(1, nlePxPerSec.value));
  const minStep = Math.max(1, 72 / nlePxPerSec.value, spanSec / 800);
  const power = 10 ** Math.floor(Math.log10(minStep));
  const interval = ([1, 2, 5, 10].find(n => n * power >= minStep) ?? 10) * power;
  return Array.from({ length: Math.floor(spanSec / interval) + 1 }, (_, i) => i * interval);
});

const selectedClipIds = ref<Set<string>>(new Set(selectedNleClipId.value ? [selectedNleClipId.value] : []));
const selectedNleClip = computed(() => nleClips.value.find((c) => c.id === selectedNleClipId.value) ?? null);
const linkCompanions = ref(true);
const hoveredClipId = ref<string | null>(null);

function setClipSelection(ids: Iterable<string>, primaryId?: string | null): void {
  const validIds = new Set(nleClips.value.map(c => c.id));
  const next = new Set<string>();
  for (const id of ids) {
    if (validIds.has(id)) next.add(id);
  }
  selectedClipIds.value = next;
  if (primaryId !== undefined) {
    selectedNleClipId.value = primaryId && next.has(primaryId) ? primaryId : (next.values().next().value ?? null);
  } else if (!selectedNleClipId.value || !next.has(selectedNleClipId.value)) {
    selectedNleClipId.value = next.values().next().value ?? null;
  }
}

function resolveNleClipSourceKind(clip: NleClip | null | undefined): VocalSourceKind | undefined {
  if (!clip) return undefined;
  if (clip.track === 'v0' || clip.track === 'v2' || clip.track === 'a3') return undefined;
  if (clip.sourceKind) return clip.sourceKind;
  const rootId = companionGroupRootId(clip, nleClips.value);
  const rootAudio = rootId ? nleClips.value.find(c => c.id === rootId) : undefined;
  if (rootAudio?.sourceKind) return rootAudio.sourceKind;
  const aid = clip.assetId ?? rootAudio?.assetId;
  if (aid) {
    const media = sessionMedia.get(aid);
    if (media?.sourceKind) return media.sourceKind;
    if (media?.transferred?.sourceKind) return media.transferred.sourceKind;
    const asset = store.project.value.assets[aid];
    if (asset?.role === 'studio_reconstruct') return 'audio-reconstruct';
    if (asset?.role === 'studio_synthesis') return 'ipa-synth';
  }
  const phrase = stagePhrase(clip);
  const hasRows = Boolean(clip.m27RowsPa?.length || rootAudio?.m27RowsPa?.length);
  return inferPhraseSourceKind(phrase, hasRows);
}

// Precomputed lookup maps to eliminate hot-path O(N) template filters & redundant source-kind resolution
const clipsByVisualLane = computed(() => {
  const map = new Map<string, NleClip[]>();
  for (const clip of nleClips.value) {
    if (!isStageVisualTrack(clip.track)) continue;
    const key = `${clip.track}/${clip.visualLane ?? 0}`;
    const list = map.get(key);
    if (list) list.push(clip);
    else map.set(key, [clip]);
  }
  return map;
});

const clipsByAudioTrack = computed(() => {
  const map = new Map<StageAudioTrack, NleClip[]>();
  for (const clip of nleClips.value) {
    if (!isStageAudioTrack(clip.track)) continue;
    const list = map.get(clip.track);
    if (list) list.push(clip);
    else map.set(clip.track, [clip]);
  }
  return map;
});

const clipSourceKindMap = computed(() => {
  const map = new Map<string, VocalSourceKind>();
  for (const clip of nleClips.value) {
    const kind = resolveNleClipSourceKind(clip);
    if (kind) map.set(clip.id, kind);
  }
  return map;
});

const assetUseCounts = computed(() => {
  const map = new Map<string, number>();
  for (const clip of nleClips.value) {
    if (!clip.assetId) continue;
    map.set(clip.assetId, (map.get(clip.assetId) ?? 0) + 1);
  }
  return map;
});

function clipVisibleWaveRange(clip: NleClip): { start: number; end: number } | null {
  const { start, end } = visibleTimeline.value;
  if (clip.endSmp <= start || clip.startSmp >= end) return null;
  const visStart = Math.max(clip.startSmp, start);
  const visEnd = Math.min(clip.endSmp, end);
  return {
    start: clip.sourceStartSmp + (visStart - clip.startSmp),
    end: clip.sourceStartSmp + (visEnd - clip.startSmp),
  };
}

const companionGroupMap = computed(() => {
  const palette = ['var(--success)', 'var(--teal)', 'var(--violet)', 'var(--accent)'];
  const rootOrder: string[] = [];
  const rootByClip = new Map<string, string>();
  for (const c of nleClips.value) {
    const rootId = companionGroupRootId(c, nleClips.value);
    if (!rootId) continue;
    rootByClip.set(c.id, rootId);
    if (!rootOrder.includes(rootId)) rootOrder.push(rootId);
  }
  const metaByClip = new Map<string, { rootId: string; badge: string; color: string; tooltip: string }>();
  for (const [clipIdKey, rootId] of rootByClip.entries()) {
    const idx = rootOrder.indexOf(rootId);
    const rootClip = nleClips.value.find(c => c.id === rootId);
    const trackLabel = rootClip ? rootClip.track.toUpperCase() : `G${idx + 1}`;
    const color = palette[idx % palette.length];
    metaByClip.set(clipIdKey, {
      rootId,
      badge: `${trackLabel}`,
      color,
      tooltip: t('studio.stage.companionTooltip', { track: trackLabel }),
    });
  }
  return metaByClip;
});

const highlightedGroupRootId = computed<string | null>(() => {
  const focusId = hoveredClipId.value ?? selectedNleClipId.value;
  return focusId ? companionGroupMap.value.get(focusId)?.rootId ?? null : null;
});
const voiceTransferPanel = ref<InstanceType<typeof VoiceTransferPanel> | null>(null);
const voiceTransferForcedOpen = ref(false);
function openVoiceTransferForClip(clipId: string): void {
  voiceTransferForcedOpen.value = true;
  inspectorAudioTab.value = 'transfer';
  void nextTick(() => voiceTransferPanel.value?.openFor(clipId));
}
const selectedAudioTrackSettings = computed(() => audioTrackSettings.value.find(track => track.id === selectedStageTarget.value));
const selectedTrackSpeaker = computed(() => {
  const row = selectedAudioTrackSettings.value;
  return store.project.value.voices[row?.voiceId ?? '']?.speaker ??
    (selectedNleClip.value ? voiceForStageClip(selectedNleClip.value)?.speaker : undefined) ?? activeSpeaker.value;
});
function setTrackName(track: StageAudioTrackSettings, event: Event) {
  const input = event.target as HTMLInputElement;
  const name = input.value.trim();
  if (name && name !== track.name) configureStageTrack(track.id, { name });
  else input.value = track.name;
}
function setTrackGain(track: StageAudioTrackSettings, event: Event) {
  const input = event.target as HTMLInputElement;
  const value = input.valueAsNumber;
  if (Number.isFinite(value) && value >= 0 && value <= 200 && value / 100 !== track.gain) configureStageTrack(track.id, { gain: value / 100 });
  else input.value = String(Math.round(track.gain * 100));
}
function moveAudioClipToTrack(clip: NleClip, targetValue: string | number) {
  const target = String(targetValue);
  if (clip.track === target || !isStageAudioTrack(target) || !audioTrackSettings.value.some(track => track.id === target)) return;
  const moved = { ...clip, track: target };
  let next = nleClips.value.map(item => item.id === clip.id ? moved : item);
  if (target === 'a3') next = next.filter(item => !companionOf(item, clip));
  else if (clip.track === 'a3') {
    const media = clip.assetId ? sessionMedia.get(clip.assetId)?.transferred : undefined;
    next.push(...placeVisualCompanions(store.project.value, next,
      voiceCompanionClips(moved, stagePhrase(clip), media?.frames, media?.rowsPa)));
  }
  if (!canPlaceTimeline(next)) return;
  nleClips.value = next;
  selectNleClip(moved);
  syncNleUndoCheckpoint(t('studio.stage.cmdMoveClipTrack', { target: target.toUpperCase() }));
}

// ===== Strict Timeline Gating (Half-Open [startSmp, endSmp) Per Track) =====
const activeClipsByTrack = computed<Record<StageTargetId, NleClip | null>>(() => {
  const t = store.playheadSmp.value;
  const active = Object.fromEntries(NLE_TRACKS.value.map(track => [track.id, null])) as Record<StageTargetId, NleClip | null>;
  for (const clip of nleClips.value) {
    if (isStageVisualTrack(clip.track) && hiddenVisualLanes.value[clip.track].has(clip.visualLane ?? 0)) continue;
    if (clip.startSmp <= t && t < clip.endSmp && (clip.visualLane ?? 0) >= (active[clip.track]?.visualLane ?? 0)) {
      active[clip.track] = clip;
    }
  }
  return active;
});

const isV0StageVisible = computed(() =>
  v0Video.value.visible && (activeClipsByTrack.value.v0 !== null || !nleClips.value.some(c => c.track === 'v0' && Boolean(c.assetId))),
);
const isV1StageVisible = computed(() => v1Tract.value.visible && activeClipsByTrack.value.v1 !== null);
const activeSprite = computed(() => assets.value.find(a => a.id === activeClipsByTrack.value.v2?.assetId));
const activeVideo = computed(() => assets.value.find(a => a.id === activeClipsByTrack.value.v0?.assetId));
const activeVideoTimeSmp = computed(() => {
  const v0Clip = activeClipsByTrack.value.v0;
  if (!v0Clip) return 0;
  return Math.max(0, store.playheadSmp.value - v0Clip.startSmp + v0Clip.sourceStartSmp);
});
const isV2StageVisible = computed(() => v2Sprite.value.visible && !!activeSprite.value?.url);
const sharedScene = computed(() => { void projectLoading.value; return !visualLimit(store.project.value, nleClips.value); });
const sceneCanvas = computed<HTMLCanvasElement | null>(() => stageMonitorRef.value?.sceneCanvas ?? null);
const liveVideoFrame = shallowRef<HTMLVideoElement | HTMLCanvasElement | null>(null);
const sceneError = ref('');
const subtitleBounds = ref<StageCaptionBounds[]>([]);
const tractBounds = ref<StageCaptionBounds[]>([]);
const titleBounds = ref<StageCaptionBounds | null>(null);
const transportFocus = shallowRef<NleClip | null>(null);
const transportRunning = ref(false);
const monitorSequence = computed(() => {
  const focus = transportFocus.value;
  const sequence = focus ? nleClips.value.filter(clip => clip.track === 'v0' || clip.id === focus.id || companionOf(clip, focus))
    : nleClips.value;
  return mixStageTrackSettings(store.project.value, sequence);
});
let stageRevision = 0;
let stageRendering = false;
let stageDrawRaf = 0;
const monitorFrameSmp = computed(() => {
  const sample = store.playheadSmp.value;
  const interval = SAMPLE_RATE_HZ / STAGE_MONITOR_FPS;
  return transportRunning.value ? Math.floor(sample / interval) * interval : sample;
});

function onStageVideoFrame(source: HTMLVideoElement | HTMLCanvasElement | null): void {
  liveVideoFrame.value = source;
  stageRevision++;
  queueStageCanvas();
}

function queueStageCanvas() {
  if (stageRendering || stageDrawRaf || !sceneCanvas.value) return;
  stageDrawRaf = requestAnimationFrame(() => {
    stageDrawRaf = 0;
    void refreshStageCanvas();
  });
}

function resolveLane0Transform(target: KeyframedTrackId): { x: number; y: number; scale: number; opacity: number } {
  if (selectedLaneFor(target) === 0) {
    const actor = getStageActor(target);
    return { x: actor.x, y: actor.y, scale: actor.scale, opacity: actor.opacity };
  }
  return evalLayerTransformAt(
    layerKeyframes.value[target],
    monitorFrameSmp.value,
    baseLayerTransform(stageLayer(store.project.value, target), target, 0),
  );
}

async function refreshStageCanvas() {
  const canvas = sceneCanvas.value;
  if (!canvas) return;
  stageRendering = true;
  const revision = stageRevision;
  const project = store.project.value;
  const current = () => stageMounted && canvas === sceneCanvas.value && project === store.project.value
    && (revision === stageRevision || transportRunning.value);
  const laneOverrides: Partial<Record<KeyframedTrackId, Record<number, { x: number; y: number; scale: number; opacity: number }>>> = {};
  for (const target of ['v1', 'v2', 'v3'] as const) {
    const lane = selectedLaneFor(target);
    if (lane > 0 && (activeTransformDragTarget.value === target || hasLaneTransformOverride(stageLayer(project, target), lane))) {
      const actor = getStageActor(target);
      laneOverrides[target] = { [lane]: { x: actor.x, y: actor.y, scale: actor.scale, opacity: actor.opacity } };
    }
  }
  try {
    await drawScene(canvas, project, store.activeClipId.value, monitorSequence.value, monitorFrameSmp.value,
      {
        v1: resolveLane0Transform('v1'),
        v2: resolveLane0Transform('v2'),
        v3: resolveLane0Transform('v3'),
      }, current, {
        overlay: !sharedScene.value,
        monitor: true,
        videoFrame: liveVideoFrame.value ?? stageMonitorRef.value?.getVideoFrameSource() ?? null,
        cinemaOverride: cinemaFx.value,
        laneOverrides,
        onSubtitleBounds(bounds) {
          if (bounds.length || subtitleBounds.value.length) subtitleBounds.value = bounds;
        },
        onTractBounds(bounds) {
          if (bounds.length || tractBounds.value.length) tractBounds.value = bounds;
        },
        onTitleBounds(bounds) {
          const prev = titleBounds.value;
          if (!bounds && !prev) return;
          if (
            bounds && prev
            && Math.abs(bounds.left - prev.left) < 1e-4
            && Math.abs(bounds.top - prev.top) < 1e-4
            && Math.abs(bounds.right - prev.right) < 1e-4
            && Math.abs(bounds.bottom - prev.bottom) < 1e-4
          ) return;
          titleBounds.value = bounds;
        },
      });
    if (current()) sceneError.value = '';
  } catch (e) {
    if (current()) sceneError.value = e instanceof Error ? e.message : t('studio.stage.sceneReadFailed');
  } finally {
    stageRendering = false;
    if (stageMounted && revision !== stageRevision) queueStageCanvas();
  }
}

const duetSubtitle = computed(() => {
  const clip = selectedNleClip.value;
  const phrase = clip?.track === 'v3' ? stagePhrase(clip) : null;
  if (!clip || !phrase) return [];
  const end = clip.sourceStartSmp + clip.endSmp - clip.startSmp;
  return phrase.syllable_order.flatMap(id => {
    const syllable = phrase.syllables[id];
    return syllable && syllable.end_smp > clip.sourceStartSmp && syllable.start_smp < end ? [syllable] : [];
  });
});
const duetSubtitleId = ref('');
const subtitleDraft = computed(() => duetSubtitle.value.find(syllable => syllable.id === duetSubtitleId.value) ?? duetSubtitle.value[0]);
const subtitleIntervalOptions = computed(() => duetSubtitle.value.map(word => ({
  value: word.id,
  label: `${formatTimecode(word.start_smp)} · ${word.text}`,
})));
const duetV2ClipOptions = computed(() => nleClips.value
  .filter(clip => clip.track === 'v2')
  .map(clip => ({ value: clip.id, label: clip.label })));
function selectSubtitleInterval(id: string | number): void {
  duetSubtitleId.value = String(id);
  const clip = selectedNleClip.value;
  const target = duetSubtitle.value.find(word => word.id === duetSubtitleId.value);
  if (clip && target) seek(clip.startSmp - clip.sourceStartSmp + target.start_smp);
}
function selectDuetV2Clip(id: string | number): void {
  const clip = nleClips.value.find(c => c.id === String(id));
  if (clip) selectNleClip(clip);
}
function editDuetSubtitle(field: 'text'|'ipa', e: Event) {
  const selected = selectedNleClip.value, syllable = subtitleDraft.value;
  const phrase = selected ? stagePhrase(selected) : null;
  if (!selected || !phrase || !syllable) return;
  const input = (e.target as HTMLInputElement).value.trim();
  if (!input && field === 'text') return;
  const next = { ...syllable, [field]: field === 'ipa' ? splitIpaToPhonemes(input) : input };
  const syllables = { ...phrase.syllables, [syllable.id]: next };
  const source = field === 'text' ? { ...phrase.source, lyrics: phrase.syllable_order.map(id => syllables[id].text).join('') } : phrase.source;
  store.executeCommand({ type: 'clip.edit', label: t('studio.stage.cmdEditSub', { text: syllable.text }), payload: { clip: { ...phrase, source, syllables } } });
}
function editDuetMix(clip: NleClip, adjustment: Partial<Pick<NleClip,'gain'|'muted'|'gainPoints'>>, label = t('studio.stage.cmdMix')) {
  stopTransport();
  nleClips.value = nleClips.value.map(item => item.id === clip.id ? { ...item,...adjustment } : item);
  syncNleUndoCheckpoint(label + ' · ' + clip.label);
}

function findNearestTrackClip(track: StageTargetId, lane?: number): NleClip | null {
  const list = nleClips.value.filter(c => c.track === track && (lane === undefined || (c.visualLane ?? 0) === lane));
  if (list.length === 0) return null;
  const t = store.playheadSmp.value;
  return [...list].sort((a, b) => Math.abs(a.startSmp - t) - Math.abs(b.startSmp - t))[0] ?? null;
}

const selectedTrackClips = computed(() => nleClips.value.filter(clip => clip.track === selectedStageTarget.value &&
  (clip.visualLane ?? 0) === selectedVisualLane.value));
const selectedTrackName = computed(() => visualTimelineTracks.value.find(track =>
  track.id === selectedStageTarget.value && track.lane === selectedVisualLane.value)?.name ??
  audioTrackOptions.value.find(track => track.value === selectedStageTarget.value)?.label ?? selectedStageTarget.value.toUpperCase());
const nearestClipForSelectedTrack = computed(() => selectedNleClip.value ??
  findNearestTrackClip(selectedStageTarget.value, selectedVisualLane.value));
const playheadInInspectorSelection = computed(() => {
  const t = store.playheadSmp.value;
  const selected = selectedNleClip.value;
  return (selected ? [selected] : selectedTrackClips.value).some(clip => clip.startSmp <= t && t < clip.endSmp);
});

function jumpPlayheadToNearestClip(track: StageTargetId): void {
  const nearest = nearestClipForSelectedTrack.value;
  if (!nearest) {
    store.pushToast(t('studio.stage.toastTrackEmpty', { track: track.toUpperCase() }), 'warning', 2200);
    return;
  }
  store.playheadSmp.value = nearest.startSmp;
  selectNleClip(nearest);
  store.pushToast(t('studio.stage.toastLocatedNearest', { track: track.toUpperCase(), tc: formatTimecode(nearest.startSmp) }), 'info', 2000);
}

const draggingKfKey = ref<string | null>(null);
function startNleKeyframeDrag(track: KeyframedTrackId, lane: number, kf: TransformKeyframe, e: PointerEvent): void {
  if (e.button !== 0) return;
  e.preventDefault();
  e.stopPropagation();
  stopTransport();
  (e.currentTarget as HTMLElement | null)?.focus?.({ preventScroll: true });
  selectedStageTarget.value = track;
  selectedVisualLane.value = lane;
  focusedAssetId.value = null;
  const origList = getLaneKeyframes(track, lane).map(item => ({ ...item }));
  const kfIndex = origList.findIndex(item => item.t_smp === kf.t_smp);
  if (kfIndex < 0) return;
  const origSmp = kf.t_smp;
  const startClientX = e.clientX;
  let moved = false;
  let curSmp = origSmp;
  const kfKey = `${track}/${lane}/${origSmp}`;
  const thresholdSmp = Math.max(1, Math.round((10 / nlePxPerSec.value) * SAMPLE_RATE_HZ));

  const onMove = (ev: PointerEvent) => {
    if (!moved && Math.abs(ev.clientX - startClientX) < 4) return;
    moved = true;
    draggingKfKey.value = kfKey;
    const raw = Math.max(0, origSmp + pointerDeltaSmp(ev.clientX, startClientX));
    let nextSmp = raw;
    if (!ev.altKey && magneticSnapEnabled.value) {
      const snap = findMagneticSnap(raw, 0, store.playheadSmp.value, nleClips.value, thresholdSmp);
      if (snap.guideSmp !== null) {
        nextSmp = snap.snappedSmp;
        activeSnapGuideSmp.value = snap.guideSmp;
      } else {
        nextSmp = quantize(raw);
        activeSnapGuideSmp.value = null;
      }
    } else {
      nextSmp = quantize(raw);
      activeSnapGuideSmp.value = null;
    }
    curSmp = nextSmp;
    const preview = origList.map((item, idx) => idx === kfIndex ? { ...item, t_smp: curSmp } : item)
      .sort((a, b) => a.t_smp - b.t_smp);
    setLaneKeyframesLocal(track, lane, preview);
    store.playheadSmp.value = curSmp;
  };
  const cleanup = () => {
    draggingKfKey.value = null;
    activeSnapGuideSmp.value = null;
    window.removeEventListener('pointermove', onMove);
    window.removeEventListener('pointerup', onUp);
    window.removeEventListener('pointercancel', onCancel);
  };
  const onUp = () => {
    cleanup();
    if (!moved || curSmp === origSmp) {
      store.playheadSmp.value = origSmp;
      const covering = nleClips.value.find(
        c => c.track === track && (c.visualLane ?? 0) === lane && c.startSmp <= origSmp && origSmp < c.endSmp,
      );
      if (covering) selectNleClip(covering);
      else chooseTrack(track, lane);
      return;
    }
    // Deduplicate if dropped onto an existing keyframe timestamp
    const merged = origList
      .filter((item, idx) => idx === kfIndex || item.t_smp !== curSmp)
      .map(item => (item.t_smp === origSmp && item === origList[kfIndex] ? { ...item, t_smp: curSmp } : item));
    commitLayerKeyframes(track, merged, t('studio.stage.cmdMoveKf', { track: track.toUpperCase(), tc: formatTimecode(curSmp) }), lane);
    store.playheadSmp.value = curSmp;
  };
  const onCancel = () => {
    cleanup();
    setLaneKeyframesLocal(track, lane, origList);
  };
  window.addEventListener('pointermove', onMove);
  window.addEventListener('pointerup', onUp);
  window.addEventListener('pointercancel', onCancel);
}

function deleteSpecificKeyframe(track: KeyframedTrackId, lane: number, tSmp: number): void {
  const list = getLaneKeyframes(track, lane);
  const next = list.filter(item => item.t_smp !== tSmp);
  if (next.length === list.length) return;
  commitLayerKeyframes(track, next, t('studio.stage.cmdDeleteKf', { target: track.toUpperCase(), tc: formatTimecode(tSmp) }), lane);
  syncActorTransformFromPlayhead(track);
  store.pushToast(t('studio.stage.toastDeletedTrackKf', { track: track.toUpperCase(), tc: formatTimecode(tSmp) }), 'info', 1800);
}

function setSpecificKeyframeEasing(track: KeyframedTrackId, lane: number, tSmp: number, ease: EasingName): void {
  const list = getLaneKeyframes(track, lane);
  const next = list.map(item => item.t_smp === tSmp ? { ...item, ease } : { ...item });
  commitLayerKeyframes(track, next, t('studio.stage.cmdSetEasing', { target: track.toUpperCase() }), lane);
}

function onKeyframeDotKeyDown(track: KeyframedTrackId, lane: number, kf: TransformKeyframe, e: KeyboardEvent): void {
  if (e.key === 'Delete' || e.key === 'Backspace') {
    e.preventDefault();
    e.stopPropagation();
    deleteSpecificKeyframe(track, lane, kf.t_smp);
  }
}

// ===== A1 Main Vocal Real-Time Sync with V1 Mouth Pose + V3 Relative Subtitle + Rich A1 Inspector =====
interface FlatA1Segment {
  syl: Syllable;
  seg: SegmentAnchor;
  sylIdx: number;
  segIdx: number;
}

const DEFAULT_TRACT_ARR_19 = tractRecordToArray19(defaultTractParams());

function isUntouchedDefaultParams(arr?: number[]): boolean {
  if (!arr || arr.length < 19) return true;
  for (let i = 0; i < 19; i++) {
    if (Math.abs((arr[i] ?? 0) - DEFAULT_TRACT_ARR_19[i]) > 1e-4) {
      return false;
    }
  }
  return true;
}

function resolveSegmentTractParams(seg: SegmentAnchor, speaker = selectedTrackSpeaker.value): Record<TractParamName, number> {
  void ptbPresetsVersion.value;
  if (seg.params && seg.params.length >= 19 && !isUntouchedDefaultParams(seg.params)) {
    return tractArray19ToRecord(seg.params);
  }
  return getFullPoseForIpa(seg.ipa, undefined, speaker).params;
}

const activeVocalNleClip = computed<NleClip | null>(() => {
  const selected = selectedNleClip.value;
  if (selected && isStageVocalTrack(selected.track)) return selected;
  if (selected?.linkedAudioId) {
    const linked = nleClips.value.find(c => c.id === selected.linkedAudioId && isStageVocalTrack(c.track));
    if (linked) return linked;
  }
  if (isStageVocalTrack(selectedStageTarget.value)) {
    return activeClipsByTrack.value[selectedStageTarget.value] ?? findNearestTrackClip(selectedStageTarget.value);
  }
  return activeClipsByTrack.value.a1 ?? findNearestTrackClip('a1');
});

const selectedClipUsesBakedAudio = computed(() => {
  const clip = activeVocalNleClip.value;
  if (!clip?.assetId) return false;
  return Boolean(sessionMedia.get(clip.assetId)?.audio);
});

const activeProjectClip = computed(() => {
  const nle = activeVocalNleClip.value;
  if (nle) {
    const p = stagePhrase(nle);
    if (p) return p;
  }
  return store.project.value.clips[store.activeClipId.value] ?? null;
});

const isScopedNonMainPhrase = computed(() => {
  const clip = activeProjectClip.value;
  return Boolean(clip && clip.id !== store.activeClipId.value);
});

const activeVocalVoice = computed(() => {
  const nle = activeVocalNleClip.value;
  const trackId = nle && isStageVocalTrack(nle.track)
    ? nle.track
    : (isStageVocalTrack(selectedStageTarget.value) ? selectedStageTarget.value : 'a1');
  const trackRow = audioTrackSettings.value.find(row => row.id === trackId);
  const voiceId = trackRow?.voiceId ?? activeProjectClip.value?.voice_id ?? store.activeVoiceId.value;
  return store.project.value.voices[voiceId] ?? null;
});

const a1Syllables = computed<Syllable[]>(() => {
  const clip = activeProjectClip.value;
  if (!clip) return [];
  return clip.syllable_order
    .map((sid) => clip.syllables[sid])
    .filter((s): s is Syllable => Boolean(s));
});

const allA1Segments = computed<FlatA1Segment[]>(() => {
  const out: FlatA1Segment[] = [];
  a1Syllables.value.forEach((syl, sylIdx) => {
    syl.segments.forEach((seg, segIdx) => {
      out.push({ syl, seg, sylIdx, segIdx });
    });
  });
  return out;
});

const activeA1LocalSmp = computed<number | null>(() => {
  const vocalClip = activeVocalNleClip.value;
  if (!vocalClip) return null;
  if (store.playheadSmp.value < vocalClip.startSmp || store.playheadSmp.value >= vocalClip.endSmp) return null;
  return Math.max(0, store.playheadSmp.value - vocalClip.startSmp + vocalClip.sourceStartSmp);
});

const activeA1Segment = computed<FlatA1Segment | null>(() => {
  const localSmp = activeA1LocalSmp.value;
  if (localSmp === null) return null;
  return (
    allA1Segments.value.find(
      (item) => item.seg.start_smp <= localSmp && localSmp < item.seg.end_smp,
    ) ?? null
  );
});

const activeV1Pose = computed(() => {
  const selected = selectedNleClip.value;
  const clip = (selected?.track === 'v1' && selected.startSmp <= store.playheadSmp.value && store.playheadSmp.value < selected.endSmp)
    ? selected
    : activeClipsByTrack.value.v1;
  if (!clip) return { track: undefined, segment: undefined, syllable: undefined };
  const phrase = stagePhrase(clip);
  const local = store.playheadSmp.value - clip.startSmp + clip.sourceStartSmp;
  const linked = nleClips.value.find(item => item.id === clip.linkedAudioId);
  const frames = clip.poseFrames ?? linked?.poseFrames ?? [];
  const range = clip.sourceLength ?? (phrase ? phrase.end_smp - phrase.start_smp : clip.endSmp - clip.startSmp);
  const motion = visualSynthesisMotion(store.project.value, nleClips.value, clip, store.activeClipId.value);
  const track = motion
    ? interpolateTrackFrame(motion.frames, (local - motion.sourceOriginSmp) / motion.sourceLengthSmp)
    : interpolateTrackFrame(frames, (local - (phrase?.start_smp ?? 0)) / Math.max(1, range));
  let segment: SegmentAnchor | undefined;
  let syllable: Syllable | undefined;
  for (const syl of stageSyllables(clip)) {
    const hit = syl.segments.find((item) => item.start_smp <= local && local < item.end_smp);
    if (hit) {
      segment = hit;
      syllable = syl;
      break;
    }
  }
  return { track, segment, syllable };
});

// Real-time 19-dim vocal tract pose & 5-field extras for V1 stage actor driven by active vocal phoneme
const stageTractParams = computed<Record<TractParamName, number>>(() => {
  void ptbPresetsVersion.value;
  const pose = activeV1Pose.value;
  if (pose.track) return tractArray19ToRecord(pose.track.params);
  if (pose.segment) return resolveSegmentTractParams(pose.segment);
  const active = activeA1Segment.value;
  if (active) return { ...resolveSegmentTractParams(active.seg) };
  return { ...store.currentTractParams.value };
});

const stageTractExtras = computed<TractPoseExtras>(() => {
  void ptbPresetsVersion.value;
  const pose = activeV1Pose.value;
  if (pose.track) return cloneTractExtras(DEFAULT_TRACT_EXTRAS);
  if (pose.segment) return extractSegmentExtras(pose.segment, selectedTrackSpeaker.value);
  const active = activeA1Segment.value;
  if (active) {
    return extractSegmentExtras(active.seg, selectedTrackSpeaker.value);
  }
  return cloneTractExtras(store.currentTractExtras.value);
});

watch([sceneCanvas, sharedScene, store.project, store.activeClipId, monitorSequence, () => nleClips.value
  .filter(clip => !isStageAudioTrack(clip.track)).map(clip => [clip.id, clip.startSmp, clip.endSmp, clip.sourceStartSmp, clip.visualLane]),
  monitorFrameSmp, transportRunning, transportFocus, activeTransformDragTarget, activeTransformDragLane,
  selectedVisualLane, hiddenVisualLanes, ptbPresetsVersion,
  cinemaFx, layerTransitions, subtitleCaptionFx, beatGrid, tractViewConfig,
  store.anatomyAppearance, store.paletteId, store.customAccentHex, store.resolvedColorMode,
  () => activeTransformDragTarget.value ? { ...getStageActor(activeTransformDragTarget.value) } : null], () => {
  stageRevision++;
  queueStageCanvas();
}, { flush: 'post', deep: true });

// Selected Phoneme in Vocal Inspector
const selectedA1Entry = computed<FlatA1Segment | null>(() => {
  const firstId = store.selectedPhonemeIds.value[0];
  if (firstId) {
    const found = allA1Segments.value.find((item) => item.seg.id === firstId);
    if (found) return found;
  }
  if (activeA1Segment.value) return activeA1Segment.value;
  return allA1Segments.value[0] ?? null;
});

const selectedA1TractParams = computed<Record<TractParamName, number>>(() => {
  const entry = selectedA1Entry.value;
  if (!entry) return { ...store.currentTractParams.value };
  return resolveSegmentTractParams(entry.seg);
});


function phonemeRoleLabel(role: SegmentAnchor['role']): string {
  if (role === 'onset') return t('studio.stage.role.onset');
  if (role === 'nucleus') return t('studio.stage.role.nucleus');
  if (role === 'coda') return t('studio.stage.role.coda');
  if (role === 'aspiration') return t('studio.stage.role.aspiration');
  return t('studio.stage.role.rest');
}

function selectA1Phoneme(syl: Syllable, seg: SegmentAnchor): void {
  store.selectedSyllableId.value = syl.id;
  store.selectedPhonemeIds.value = [seg.id];
  a1DurDraftMs.value = null;
  const speaker = selectedTrackSpeaker.value;
  const pose = resolveSegmentTractParams(seg, speaker);
  const extras = extractSegmentExtras(seg, speaker);
  store.currentTractParams.value = { ...pose };
  store.currentTractExtras.value = cloneTractExtras(extras);
  void store.requestVtlPose(pose, speaker, extras);
  const vocalClip = activeVocalNleClip.value;
  if (vocalClip) {
    selectedNleClipId.value = vocalClip.id;
    store.playheadSmp.value = Math.max(vocalClip.startSmp, vocalClip.startSmp + seg.start_smp - vocalClip.sourceStartSmp);
  } else {
    store.playheadSmp.value = seg.start_smp;
  }
}

// Vocal Inline Phoneme Duration Retiming (strictly validated by @vocalcut/core retime())
const a1DurDraftMs = ref<number | null>(null);
const selectedA1DurMs = computed(() => {
  if (a1DurDraftMs.value !== null) return a1DurDraftMs.value;
  const entry = selectedA1Entry.value;
  if (!entry) return 100;
  return Math.round(samplesToMs(entry.seg.end_smp - entry.seg.start_smp));
});

function onA1DurationInput(val: number): void {
  a1DurDraftMs.value = val;
}

function commitA1SegmentDuration(newMs: number): void {
  a1DurDraftMs.value = null;
  const entry = selectedA1Entry.value;
  const clip = activeProjectClip.value;
  if (!entry || !clip) return;
  const targetEndSmp = entry.seg.start_smp + msToSamples(newMs);
  const isSharedMain = clip.id === store.activeClipId.value;
  const anchors = isSharedMain
    ? store.project.value.phonation_anchors
    : (clip.annotation_controls?.phonation_anchors ?? {});
  const pins = isSharedMain
    ? (store.project.value.f0_pins ?? [])
    : (clip.annotation_controls?.f0_pins ?? []);
  const res = retime(
    clip,
    {
      clip_id: clip.id,
      syllable_id: entry.syl.id,
      segment_id: entry.seg.id,
      new_end_smp: targetEndSmp,
    },
    anchors,
    pins,
  );
  if (!res.ok) {
    store.pushToast(res.error.hint, 'danger', 4200);
    return;
  }
  const deltaSmp = res.value.clip.end_smp - clip.end_smp;
  const updatedClip: Clip = isSharedMain
    ? res.value.clip
    : {
      ...res.value.clip,
      annotation_controls: {
        ...(clip.annotation_controls ?? { phonation_anchor_order: [], phonation_anchors: {} }),
        phonation_anchors: res.value.phonation_anchors,
        phonation_anchor_order: Object.keys(res.value.phonation_anchors),
        f0_pins: res.value.f0_pins,
      },
    };
  const commands: WorkbenchCommand[] = [
    {
      type: 'clip.edit',
      payload: isSharedMain
        ? { clip: updatedClip, retimed: res.value }
        : { clip: updatedClip },
    },
  ];
  if (deltaSmp !== 0) {
    const nextTimeline = nleClips.value.map(item => {
      const pId = stagePhrase(item)?.id;
      if (pId !== clip.id) return item;
      const nextEnd = Math.max(item.startSmp + msToSamples(20), item.endSmp + deltaSmp);
      const nextLen = item.sourceLength !== undefined ? Math.max(msToSamples(20), item.sourceLength + deltaSmp) : undefined;
      return { ...item, endSmp: nextEnd, ...(nextLen !== undefined ? { sourceLength: nextLen } : {}) };
    });
    if (!placementCollision(nleClips.value, nextTimeline)) {
      const v0 = stageLayer(store.project.value, 'v0');
      if (v0) {
        commands.push({
          type: 'visual.set_keys',
          payload: { layer_id: v0.id, keys: { nle_meta: timelineKeys(nextTimeline) } },
        });
      }
    }
  }
  store.executeCommand({
    type: 'batch',
    label: t('studio.stage.cmdRetimePhone', { ipa: entry.seg.ipa, ms: Math.round(newMs) }),
    payload: { commands },
  });
  if (res.value.warnings.length > 0) {
    store.pushToast(res.value.warnings[0], 'warning', 2800);
  }
}

// Track-scoped VoQS anchors & voice source controls (isolated from main A1 when inspecting non-main phrases/tracks)
const scopedPhonationAnchors = computed<PhonationAnchor[]>(() => {
  if (!isScopedNonMainPhrase.value) return store.phonationAnchors.value;
  const ctrl = activeProjectClip.value?.annotation_controls;
  if (!ctrl?.phonation_anchors) return [];
  return Object.values(ctrl.phonation_anchors).sort((a, b) => a.t_smp - b.t_smp);
});

const a1PhonationTargetSmp = computed<number>(() => {
  if (activeA1LocalSmp.value !== null) return Math.max(0, Math.round(activeA1LocalSmp.value));
  if (selectedA1Entry.value) return Math.max(0, Math.round(selectedA1Entry.value.seg.start_smp));
  return Math.max(0, Math.round(store.playheadSmp.value));
});

const nearbyA1Anchor = computed<PhonationAnchor | undefined>(() => {
  const t = a1PhonationTargetSmp.value;
  return scopedPhonationAnchors.value.reduce<PhonationAnchor | undefined>((best, anchor) => {
    const distance = Math.abs(anchor.t_smp - t);
    return distance <= KEYFRAME_SNAP_SMP && (!best || distance < Math.abs(best.t_smp - t)) ? anchor : best;
  }, undefined);
});

const f0DraftHz = ref<number | null>(null);
const prDraftPa = ref<number | null>(null);

const a1F0DisplayHz = computed(() => {
  if (f0DraftHz.value !== null) return f0DraftHz.value;
  if (isScopedNonMainPhrase.value || (activeVocalVoice.value && activeVocalVoice.value.id !== store.activeVoiceId.value)) {
    return activeVocalVoice.value?.f0_ref_hz ?? nearbyA1Anchor.value?.glottis?.f0_hz ?? store.currentGlottisParams.value.f0_hz;
  }
  return store.currentGlottisParams.value.f0_hz;
});

const a1PrDisplayPa = computed(() => {
  if (prDraftPa.value !== null) return prDraftPa.value;
  if (isScopedNonMainPhrase.value) {
    return nearbyA1Anchor.value?.glottis?.pr_pa ?? scopedPhonationAnchors.value[0]?.glottis?.pr_pa ?? store.currentGlottisParams.value.pr_pa;
  }
  return store.currentGlottisParams.value.pr_pa;
});

function commitGlottisField(key: 'f0_hz' | 'pr_pa', val: number): void {
  if (key === 'f0_hz') f0DraftHz.value = null;
  else prDraftPa.value = null;
  const candidate = { ...store.currentGlottisParams.value, [key]: val };
  const validated = validateGlottisM27(candidate);
  if (!validated.ok) {
    store.pushToast(validated.error.hint, 'danger', 3600);
    return;
  }

  const isIndependentScope = isScopedNonMainPhrase.value
    || Boolean(activeVocalVoice.value && activeVocalVoice.value.id !== store.activeVoiceId.value);

  if (!isIndependentScope) {
    store.executeCommand({
      type: 'voice.set_glottis',
      label: key === 'f0_hz' ? t('studio.stage.cmdAdjustSourceF0', { val: Math.round(val) }) : t('studio.stage.cmdAdjustSourcePr', { val: Math.round(val) }),
      payload: { [key]: val },
    });
    return;
  }

  if (key === 'f0_hz') {
    const nle = activeVocalNleClip.value;
    const trackId = nle && isStageVocalTrack(nle.track)
      ? nle.track
      : (isStageVocalTrack(selectedStageTarget.value) ? selectedStageTarget.value : 'a1');
    const project: VcProject = JSON.parse(JSON.stringify(store.project.value));
    const tracks = stageAudioSettings(project);
    const row = tracks.find(t => t.id === trackId);
    const baseVoiceId = row?.voiceId ?? activeProjectClip.value?.voice_id ?? store.activeVoiceId.value;
    const baseVoice = project.voices[baseVoiceId] ?? project.voices[project.voice_order[0]];
    if (!baseVoice) return;
    let targetVoiceId = row?.voiceId;
    if (!targetVoiceId || targetVoiceId === store.activeVoiceId.value) {
      targetVoiceId = 'studio_voice_' + crypto.randomUUID();
      project.voices[targetVoiceId] = { ...baseVoice, id: targetVoiceId, f0_ref_hz: val };
      project.voice_order.push(targetVoiceId);
      if (row) {
        row.voiceId = targetVoiceId;
        const v0 = stageLayer(project, 'v0');
        if (v0) v0.keys = { ...v0.keys, nle_audio_tracks: stageAudioTrackKeys(tracks, existingRemovedDefaultTracks(project)) };
      }
    } else {
      project.voices[targetVoiceId] = { ...project.voices[targetVoiceId], f0_ref_hz: val };
    }
    if (activeProjectClip.value && project.clips[activeProjectClip.value.id]) {
      project.clips[activeProjectClip.value.id].voice_id = targetVoiceId;
    }
    store.executeCommand({
      type: 'project.replace',
      label: t('studio.stage.cmdAdjustTrackF0', { track: trackId.toUpperCase(), val: Math.round(val) }),
      payload: { project },
    });
    return;
  }

  // Track-scoped PR (Pa) stored inside this phrase's annotation_controls without mutating main A1
  const clip = activeProjectClip.value;
  if (!clip) return;
  const tSmp = a1PhonationTargetSmp.value;
  const existing = nearbyA1Anchor.value;
  const baseGlottis = { ...(existing?.glottis ?? PHONATION_M27_ANCHORS.modal), f0_hz: a1F0DisplayHz.value, pr_pa: val };
  const nextAnchor: PhonationAnchor = existing
    ? { ...existing, glottis: baseGlottis }
    : {
      id: `pa_${crypto.randomUUID()}`,
      t_smp: tSmp,
      regime: 'modal',
      blend: 1,
      glottis: baseGlottis,
    };
  const nextList = [
    ...scopedPhonationAnchors.value.filter(a => a.id !== nextAnchor.id && a.t_smp !== nextAnchor.t_smp),
    nextAnchor,
  ].sort((a, b) => a.t_smp - b.t_smp);
  const nextMap = Object.fromEntries(nextList.map(a => [a.id, a]));
  const updatedClip: Clip = {
    ...clip,
    annotation_controls: {
      ...(clip.annotation_controls ?? { phonation_anchor_order: [], phonation_anchors: {} }),
      phonation_anchors: nextMap,
      phonation_anchor_order: nextList.map(a => a.id),
    },
  };
  store.executeCommand({
    type: 'clip.edit',
    label: t('studio.stage.cmdAdjustClipPr', { val: Math.round(val) }),
    payload: { clip: updatedClip },
  });
}

function applyA1Voqs(profile: VoqsProfile, take: VoqsTake, height?: number): void {
  if (!isScopedNonMainPhrase.value) {
    writeRecordedVoqs(store, profile, take, a1PhonationTargetSmp.value, nearbyA1Anchor.value, height);
    return;
  }
  const clip = activeProjectClip.value;
  if (!clip) return;
  const update = nearbyA1Anchor.value;
  const tSmp = update?.t_smp ?? a1PhonationTargetSmp.value;
  const basePatch = voqsAnchorPatch(profile, take, height);
  const mixed = profile.group === 'height' ? null : interpolateGlottis10D(PHONATION_M27_ANCHORS.modal, take.glottis, 1);
  const glottis = mixed && mixed.ok
    ? { ...mixed.value, f0_hz: profile.group === 'closure' ? PHONATION_M27_ANCHORS.modal.f0_hz : mixed.value.f0_hz }
    : { ...take.glottis };
  const anchor: PhonationAnchor = {
    ...update,
    ...basePatch,
    blend: 1,
    glottis,
    id: update?.id ?? `pa_${crypto.randomUUID()}`,
    t_smp: Math.max(0, Math.round(tSmp)),
  };
  const nextList = [
    ...scopedPhonationAnchors.value.filter(a => a.id !== anchor.id && a.t_smp !== anchor.t_smp),
    anchor,
  ].sort((a, b) => a.t_smp - b.t_smp);
  const nextMap = Object.fromEntries(nextList.map(a => [a.id, a]));
  const updatedClip: Clip = {
    ...clip,
    annotation_controls: {
      ...(clip.annotation_controls ?? { phonation_anchor_order: [], phonation_anchors: {} }),
      phonation_anchors: nextMap,
      phonation_anchor_order: nextList.map(a => a.id),
    },
  };
  const res = store.executeCommand({
    type: 'clip.edit',
    label: t('studio.stage.cmdWriteVoqs', { symbol: profile.symbol, label: profile.label }),
    payload: { clip: updatedClip },
  });
  if (res.ok) store.pushToast(t('studio.stage.toastWroteVoqs', { symbol: profile.symbol, label: profile.label }), 'success');
}

// Vocal ±200 ms Local Window Audition (uses selectedTrackSpeaker and track-scoped F0/PR)
const isAuditioningA1 = ref(false);

async function auditionSelectedPhonemeLocal(): Promise<void> {
  stopTransport();
  const entry = selectedA1Entry.value;
  const clip = activeProjectClip.value;
  const speaker = selectedTrackSpeaker.value;
  const padSmp = msToSamples(200);

  if (clip && entry && clip.end_smp > clip.start_smp) {
    const startSmp = Math.max(clip.start_smp, entry.seg.start_smp - padSmp);
    const endSmp = Math.min(clip.end_smp, entry.seg.end_smp + padSmp);
    if (endSmp > startSmp) {
      const durationMs = Math.round(samplesToMs(endSmp - startSmp));
      isAuditioningA1.value = true;
      try {
        const buf = await store.synthesizeRange({
          annotation: true,
          phrase: clip.id === store.activeClipId.value ? undefined : clip,
          clipId: clip.id,
          speaker,
          startSmp,
          endSmp,
          mode: voiceRenderMode.value,
          ipaPoseSource: textPoseSource.value,
          cacheWaveform: false,
        });
        if (buf) {
          await store.playAudioBuffer(buf, { voiceAutoGain: synthesisGainMode.value === 'peak' });
          store.pushToast(t('studio.stage.toastAuditionPhone', { speaker, ipa: entry.seg.ipa, ms: durationMs }), 'info', 2000);
        }
      } finally {
        isAuditioningA1.value = false;
      }
      return;
    }
  }

  const centerSmp = entry
    ? Math.round((entry.seg.start_smp + entry.seg.end_smp) / 2)
    : (activeA1LocalSmp.value ?? store.playheadSmp.value);
  const startSmp = Math.max(0, centerSmp - padSmp);
  const endSmp = centerSmp + padSmp;
  const durationMs = Math.max(400, Math.round(samplesToMs(endSmp - startSmp)));
  const tractPose = entry ? selectedA1TractParams.value : stageTractParams.value;
  const tractExtras = entry
    ? extractSegmentExtras(entry.seg, speaker)
    : cloneTractExtras(stageTractExtras.value);
  const height = nearbyA1Anchor.value?.larynx_height_cm;
  store.currentTractExtras.value = height === undefined ? tractExtras : { ...tractExtras, larynx_height: height };

  isAuditioningA1.value = true;
  try {
    const glottis = {
      ...store.currentGlottisParams.value,
      ...(nearbyA1Anchor.value?.glottis ?? {}),
      f0_hz: a1F0DisplayHz.value,
      pr_pa: a1PrDisplayPa.value,
    };
    const buf = await store.synthesizeRange({
      speaker,
      startSmp,
      endSmp,
      durationMs,
      tractParams: tractPose,
      glottis,
      f0Hz: a1F0DisplayHz.value,
      cacheWaveform: false,
    });
    if (buf) {
      await store.playAudioBuffer(buf, { voiceAutoGain: synthesisGainMode.value === 'peak' });
      const lbl = entry ? `/${entry.seg.ipa}/` : formatTimecode(centerSmp);
      store.pushToast(t('studio.stage.toastAuditionWindow', { speaker, label: lbl, ms: durationMs }), 'info', 2000);
    }
  } finally {
    isAuditioningA1.value = false;
  }
}

function smpToNleX(smp: number): number {
  return (smp / SAMPLE_RATE_HZ) * nlePxPerSec.value;
}

function nleXToSmp(x: number): number {
  return Math.max(0, Math.round((x / nlePxPerSec.value) * SAMPLE_RATE_HZ));
}

function collisionMessage(clip: NleClip) {
  return t('studio.stage.overlapMsg', { track: clip.track.toUpperCase(), label: clip.label });
}

function canPlaceTimeline(next: readonly NleClip[]) {
  const collision = placementCollision(nleClips.value, next);
  if (!collision) return true;
  store.pushToast(collisionMessage(collision), 'warning');
  return false;
}

function syncNleUndoCheckpoint(label: string): void {
  // Mirror lightweight timeline snapshot into project layer metadata so unified Ctrl+Z tracks NLE edits
  store.executeCommand({
    type: 'visual.set_keys',
    label,
    payload: {
      layer_id: stageLayer(store.project.value, 'v0')?.id,
      visible: v0Video.value.visible,
      keys: {
        nle_meta: timelineKeys(nleClips.value),
      },
    },
  });
}

const focusedPhraseSource = ref<string|null>(null);
const magneticSnapEnabled = ref(true);
const activeSnapGuideSmp = ref<number | null>(null);
const collisionClipIds = ref<Set<string>>(new Set());
const nleCanvasRef = ref<HTMLDivElement | null>(null);
const marqueeBox = ref<{ left: number; top: number; width: number; height: number } | null>(null);

function selectNleClip(clip: NleClip, opts?: { additive?: boolean; range?: boolean; keepGroup?: boolean }): void {
  pendingPianoPitch.value = null;
  focusedPhraseSource.value = clip.phraseId ?? (['a1', 'v1', 'v3'].includes(clip.track) ? store.activeClipId.value : null);
  const audioTrack = isStageVocalTrack(clip.track) ? clip.track : nleClips.value.find(item => item.id === clip.linkedAudioId)?.track;
  if (audioTrack && isStageVocalTrack(audioTrack)) arrangerStageTarget.value = audioTrack;
  if (isStageAudioTrack(clip.track)) assetAudioTarget.value = clip.track;

  if (opts?.additive) {
    const next = new Set(selectedClipIds.value);
    if (next.has(clip.id) && next.size > 1) {
      next.delete(clip.id);
      setClipSelection(next);
    } else {
      next.add(clip.id);
      setClipSelection(next, clip.id);
    }
  } else if (opts?.range && selectedNleClip.value && sameTimelineLane(selectedNleClip.value, clip)) {
    const lo = Math.min(selectedNleClip.value.startSmp, clip.startSmp);
    const hi = Math.max(selectedNleClip.value.endSmp, clip.endSmp);
    const laneMatches = nleClips.value
      .filter(item => sameTimelineLane(item, clip) && item.endSmp > lo && item.startSmp < hi)
      .map(item => item.id);
    setClipSelection([...selectedClipIds.value, ...laneMatches, clip.id], clip.id);
  } else if (opts?.keepGroup && selectedClipIds.value.has(clip.id) && selectedClipIds.value.size > 1) {
    selectedNleClipId.value = clip.id;
  } else {
    setClipSelection([clip.id], clip.id);
  }

  const prevTarget = selectedStageTarget.value;
  selectedStageTarget.value = clip.track;
  selectedVisualLane.value = clip.visualLane ?? 0;
  focusedAssetId.value = null;
  if (prevTarget !== clip.track) {
    if (isStageAudioTrack(clip.track) && !isStageVocalTrack(clip.track) && inspectorAudioTab.value === 'phoneme') {
      inspectorAudioTab.value = 'mix';
    }
  }
}

function pointerDeltaSmp(clientX: number, startX: number) {
  return Math.round((clientX - startX) * SAMPLE_RATE_HZ / (getCurrentPageScale() * nlePxPerSec.value));
}

function startClipMove(clip: NleClip, e: PointerEvent): void {
  if (e.button !== 0 || (e.target as HTMLElement).closest('.nle-trim, .nle-clip-del')) return;
  (e.currentTarget as HTMLElement).focus({ preventScroll: true });
  e.preventDefault();
  if (e.ctrlKey || e.metaKey) {
    selectNleClip(clip, { additive: true });
    return;
  }
  if (e.shiftKey) {
    selectNleClip(clip, { range: true });
    return;
  }
  const wasInMultiSelect = selectedClipIds.value.size > 1 && selectedClipIds.value.has(clip.id);
  selectNleClip(clip, { keepGroup: wasInMultiSelect });

  const origin = { ...clip };
  const movingMap = new Map<string, NleClip>();
  movingMap.set(clip.id, clip);
  const seedList = wasInMultiSelect
    ? nleClips.value.filter(item => selectedClipIds.value.has(item.id))
    : [clip];
  for (const seed of seedList) {
    movingMap.set(seed.id, seed);
    if (linkCompanions.value) {
      for (const peer of companionPeersOf(seed, nleClips.value)) {
        movingMap.set(peer.id, peer);
      }
    }
  }
  const moving = [...movingMap.values()];
  const originals = moving.map(item => ({ ...item }));
  const others = nleClips.value.filter(item => !movingMap.has(item.id));
  const minOrigStart = Math.min(...originals.map(item => item.startSmp));
  const allowCrossTrack = !wasInMultiSelect;
  const snapThresholdSmp = Math.max(1, Math.round((10 / nlePxPerSec.value) * SAMPLE_RATE_HZ));
  let hasDragged = false;
  let lastCollision: NleClip | undefined;

  const onMove = (ev: PointerEvent) => {
    const rawPointerDelta = pointerDeltaSmp(ev.clientX, e.clientX);
    if (!hasDragged && Math.abs(ev.clientX - e.clientX) < 3 && Math.abs(ev.clientY - e.clientY) < 4) return;
    if (!hasDragged) {
      hasDragged = true;
      stopTransport();
    }

    const laneEl = document.elementFromPoint(ev.clientX, ev.clientY)?.closest<HTMLElement>('.ss-nle-lane');
    const targetTrack = laneEl?.dataset.track;
    const destination: NleClip = { ...origin };
    if (allowCrossTrack) {
      if (targetTrack === origin.track && isStageVisualTrack(origin.track)) {
        destination.visualLane = Number(laneEl?.dataset.lane) || undefined;
      } else if (targetTrack && isStageAudioTrack(targetTrack) && isStageAudioTrack(origin.track)) {
        destination.track = targetTrack;
      }
    }

    const clampedRaw = Math.max(-minOrigStart, rawPointerDelta);
    const candidateStart = origin.startSmp + clampedRaw;
    let delta = clampedRaw;
    if (!ev.altKey && magneticSnapEnabled.value) {
      const snap = findMagneticSnap(candidateStart, origin.endSmp - origin.startSmp, store.playheadSmp.value, others, snapThresholdSmp);
      if (snap.guideSmp !== null) {
        delta = Math.max(-minOrigStart, snap.snappedSmp - origin.startSmp);
        activeSnapGuideSmp.value = snap.guideSmp;
      } else {
        delta = Math.max(-minOrigStart, quantize(candidateStart) - origin.startSmp);
        activeSnapGuideSmp.value = null;
      }
    } else {
      delta = Math.max(-minOrigStart, quantize(candidateStart) - origin.startSmp);
      activeSnapGuideSmp.value = null;
    }

    const primaryOverride = allowCrossTrack
      ? { track: destination.track, visualLane: destination.visualLane }
      : undefined;
    lastCollision = detectMoveCollision(originals, others, delta, primaryOverride);
    collisionClipIds.value = lastCollision ? new Set(moving.map(item => item.id)) : new Set();

    if (allowCrossTrack) {
      clip.track = destination.track;
      clip.visualLane = destination.visualLane;
      selectedStageTarget.value = clip.track;
      selectedVisualLane.value = clip.visualLane ?? 0;
    }
    for (const [index, item] of moving.entries()) {
      item.startSmp = originals[index].startSmp + delta;
      item.endSmp = originals[index].endSmp + delta;
    }
  };
  const cleanup = () => {
    activeSnapGuideSmp.value = null;
    collisionClipIds.value = new Set();
    window.removeEventListener('pointermove', onMove);
    window.removeEventListener('pointerup', onUp);
    window.removeEventListener('pointercancel', onCancel);
  };
  const onUp = () => {
    cleanup();
    if (!hasDragged) {
      if (wasInMultiSelect) selectNleClip(clip);
      return;
    }
    if (lastCollision) {
      moving.forEach((item, index) => Object.assign(item, originals[index]));
      selectNleClip(clip, { keepGroup: wasInMultiSelect });
      store.pushToast(collisionMessage(lastCollision), 'warning');
      return;
    }
    const changedTrack = clip.track !== origin.track;
    const changed = clip.startSmp !== origin.startSmp || !sameTimelineLane(clip, origin);
    if (!changed) return;

    if (allowCrossTrack && changedTrack && isStageAudioTrack(origin.track) && isStageAudioTrack(clip.track)) {
      if (clip.track === 'a3') {
        nleClips.value = nleClips.value.filter(item => !companionOf(item, clip));
      } else if (origin.track === 'a3') {
        const media = clip.assetId ? sessionMedia.get(clip.assetId)?.transferred : undefined;
        const companions = placeVisualCompanions(
          store.project.value,
          nleClips.value,
          voiceCompanionClips(clip, stagePhrase(clip), media?.frames, media?.rowsPa),
        );
        const withCompanions = [...nleClips.value, ...companions];
        if (!placementCollision(nleClips.value, withCompanions)) {
          nleClips.value = withCompanions;
        }
      }
    }

    selectNleClip(clip, { keepGroup: wasInMultiSelect });
    syncNleUndoCheckpoint(wasInMultiSelect ? t('studio.stage.cmdBatchMove', { count: selectedClipIds.value.size }) : t('studio.stage.cmdMoveClip', { label: clip.label }));
  };
  const onCancel = () => {
    cleanup();
    moving.forEach((item, index) => Object.assign(item, originals[index]));
    selectNleClip(clip, { keepGroup: wasInMultiSelect });
  };
  window.addEventListener('pointermove', onMove);
  window.addEventListener('pointerup', onUp);
  window.addEventListener('pointercancel', onCancel);
}

function sourceTrimLimits(clip: NleClip) {
  const phrase = stagePhrase(clip);
  const asset = clip.assetId ? store.project.value.assets[clip.assetId] : undefined;
  const usesPhraseTime = phrase && !asset;
  const start = usesPhraseTime ? phrase.start_smp : 0;
  const end = asset?.duration_smp ?? (usesPhraseTime ? phrase.end_smp : clip.sourceLength ?? Infinity);
  return { start, end };
}

function startClipTrim(clip: NleClip, side: 'left' | 'right', e: PointerEvent): void {
  if (e.button !== 0) return;
  e.preventDefault();
  e.stopPropagation();
  stopTransport();
  selectNleClip(clip);
  const origStart = clip.startSmp, origEnd = clip.endSmp;
  const minDur = Math.min(origEnd - origStart, Math.max(1, Math.round(SAMPLE_RATE_HZ / store.project.value.settings.fps)));
  const peers = linkCompanions.value
    ? companionPeersOf(clip, nleClips.value).filter(item => item.startSmp === origStart && item.endSmp === origEnd)
    : [];
  const editing = [clip, ...peers];
  const sourceStarts = editing.map(item => item.sourceStartSmp);
  const others = nleClips.value.filter(item => !editing.includes(item));
  const snapThresholdSmp = Math.max(1, Math.round((10 / nlePxPerSec.value) * SAMPLE_RATE_HZ));
  let first = 0, last = Infinity;
  for (const item of editing) {
    const gap = timelineGap(item, others);
    const source = sourceTrimLimits(item);
    first = Math.max(first, gap.start, Math.min(origStart, origStart + source.start - item.sourceStartSmp));
    last = Math.min(last, gap.end, Math.max(origEnd, origStart + source.end - item.sourceStartSmp));
  }
  const onMove = (ev: PointerEvent) => {
    const delta = pointerDeltaSmp(ev.clientX, e.clientX);
    const rawEdge = side === 'left' ? origStart + delta : origEnd + delta;
    let snappedEdge = rawEdge;
    if (!ev.altKey && magneticSnapEnabled.value) {
      const snap = findMagneticSnap(rawEdge, 0, store.playheadSmp.value, others, snapThresholdSmp);
      if (snap.guideSmp !== null) {
        snappedEdge = snap.snappedSmp;
        activeSnapGuideSmp.value = snap.guideSmp;
      } else {
        snappedEdge = quantize(rawEdge);
        activeSnapGuideSmp.value = null;
      }
    } else {
      snappedEdge = quantize(rawEdge);
      activeSnapGuideSmp.value = null;
    }
    for (const [index, item] of editing.entries()) {
      if (side === 'left') {
        item.startSmp = Math.max(first, Math.min(origEnd - minDur, snappedEdge));
        item.sourceStartSmp = sourceStarts[index] + item.startSmp - origStart;
      } else {
        item.endSmp = Math.min(last, Math.max(origStart + minDur, snappedEdge));
      }
    }
  };
  const cleanup = () => {
    activeSnapGuideSmp.value = null;
    window.removeEventListener('pointermove', onMove);
    window.removeEventListener('pointerup', onUp);
    window.removeEventListener('pointercancel', onCancel);
  };
  const onUp = () => {
    cleanup();
    if (origStart !== clip.startSmp || origEnd !== clip.endSmp) syncNleUndoCheckpoint(t('studio.stage.cmdTrimClip', { label: clip.label }));
  };
  const onCancel = () => {
    cleanup();
    editing.forEach((item, index) => Object.assign(item, { startSmp: origStart, endSmp: origEnd, sourceStartSmp: sourceStarts[index] }));
  };
  window.addEventListener('pointermove', onMove);
  window.addEventListener('pointerup', onUp);
  window.addEventListener('pointercancel', onCancel);
}

const selectedTextCuts = computed(() => {
  const clip = selectedNleClip.value;
  return clip ? textSplitSamples(clip, stageSyllables(clip)) : [];
});

function splitSelectedClip(cuts: readonly number[], byText = false) {
  const clip = selectedNleClip.value;
  if (!clip || !cuts.length) return;
  stopTransport();
  const result = splitTimelineClips(nleClips.value, clip, cuts, linkCompanions.value, byText ? stageSyllables(clip) : undefined);
  if (!result.selected.length) return;
  nleClips.value = result.clips;
  const position = byText ? store.playheadSmp.value : cuts[0];
  selectNleClip(result.selected.find(item => item.startSmp <= position && position < item.endSmp) ?? result.selected[0]);
  syncNleUndoCheckpoint(byText ? t('studio.stage.cmdSplitByText', { label: clip.label }) : t('studio.stage.cmdSplitAtPlayhead', { label: clip.label }));
  store.pushToast(byText ? t('studio.stage.toastSplitByText', { count: cuts.length }) : t('studio.stage.toastSplitAtPlayhead', { tc: formatTimecode(position) }), 'success', 2000);
}

function splitAtPlayhead() {
  const clip = selectedNleClip.value;
  const playhead = store.playheadSmp.value;
  if (!clip || playhead <= clip.startSmp || playhead >= clip.endSmp) {
    store.pushToast(t('studio.stage.toastMovePlayheadInside'), 'info');
    return;
  }
  splitSelectedClip([playhead]);
}

function cloneNleClipData(clip: NleClip): NleClip {
  return {
    ...clip,
    gainPoints: clip.gainPoints?.map(pt => ({ ...pt })),
    poseFrames: clip.poseFrames?.map(f => ({ u: f.u, params: [...f.params] })),
    m27RowsPa: clip.m27RowsPa?.map(row => [...row]),
    arrangementInstrument: clip.arrangementInstrument
      ? {
        instrument: clip.arrangementInstrument.instrument,
        regions: clip.arrangementInstrument.regions?.map(r => ({ ...r })),
      }
      : undefined,
    arrangerOrigin: clip.arrangerOrigin ? { ...clip.arrangerOrigin } : undefined,
  };
}

function copySelectedClip(): void {
  if (!selectedNleClip.value) return;
  const copied = cloneNleClipData(selectedNleClip.value);
  const companions = nleClips.value
    .filter(item => item.linkedAudioId === selectedNleClip.value?.id)
    .map(item => cloneNleClipData(item));
  // Copying a standalone visual clip detaches it from its original audio parent.
  if (isStageVisualTrack(copied.track)) {
    delete copied.linkedAudioId;
    delete copied.arrangementVoiceId;
  }
  clipboardClip.value = copied;
  clipboardCompanions.value = companions;
  store.pushToast(t('studio.stage.toastCopiedClip', { label: clipboardClip.value.label }), 'info', 1800);
}

function duplicateClipCompanions(base: NleClip, target: NleClip, companions: readonly NleClip[]) {
  const delta = target.startSmp - base.startSmp;
  return companions.map(item => {
    const startSmp = Math.max(0, item.startSmp + delta);
    const cloned = cloneNleClipData(item);
    return {
      ...cloned,
      id: crypto.randomUUID(),
      linkedAudioId: target.id,
      startSmp,
      endSmp: startSmp + item.endSmp - item.startSmp,
    };
  });
}

function pasteClipboardClip(): void {
  if (!clipboardClip.value) {
    store.pushToast(t('studio.stage.toastClipboardEmpty'), 'warning', 1800);
    return;
  }
  const projectAssets = store.project.value.assets;
  if ([clipboardClip.value, ...clipboardCompanions.value].some(clip => clip.assetId && !projectAssets[clip.assetId])) {
    store.pushToast(t('studio.stage.toastClipboardAssetMissing'), 'warning');
    return;
  }
  const dur = clipboardClip.value.endSmp - clipboardClip.value.startSmp;
  const base = cloneNleClipData(clipboardClip.value);
  if (isStageVisualTrack(base.track)) {
    delete base.linkedAudioId;
    delete base.arrangementVoiceId;
  }
  const pasted: NleClip = {
    ...base,
    id: crypto.randomUUID(),
    startSmp: store.playheadSmp.value,
    endSmp: store.playheadSmp.value + dur,
    label: `${clipboardClip.value.label.replace(/\s*\[(?:粘贴|克隆|Pasted|Copy|貼付|複製)\]$/u, '')} [${t('studio.stage.tagPasted')}]`,
  };
  const rawCompanions = duplicateClipCompanions(clipboardClip.value, pasted, clipboardCompanions.value);
  const placedCompanions = placeVisualCompanions(store.project.value, [...nleClips.value, pasted], rawCompanions);
  const next = [...nleClips.value, pasted, ...placedCompanions];
  if (!canPlaceTimeline(next)) return;
  nleClips.value = next;
  selectNleClip(pasted);
  syncNleUndoCheckpoint(t('studio.stage.cmdPasteClip', { label: pasted.label }));
}

function cloneSelectedClip(): void {
  const c = selectedNleClip.value;
  if (!c) return;
  const dur = c.endSmp - c.startSmp;
  const base = cloneNleClipData(c);
  if (isStageVisualTrack(base.track)) {
    delete base.linkedAudioId;
    delete base.arrangementVoiceId;
  }
  const cloned: NleClip = {
    ...base,
    id: crypto.randomUUID(),
    startSmp: c.endSmp + msToSamples(80),
    endSmp: c.endSmp + msToSamples(80) + dur,
    label: `${c.label.replace(/\s*\[(?:粘贴|克隆|Pasted|Copy|貼付|複製)\]$/u, '')} [${t('studio.stage.tagCloned')}]`,
  };
  const rawCompanions = duplicateClipCompanions(c, cloned, nleClips.value.filter(item => item.linkedAudioId === c.id));
  const placedCompanions = placeVisualCompanions(store.project.value, [...nleClips.value, cloned], rawCompanions);
  const next = [...nleClips.value, cloned, ...placedCompanions];
  if (!canPlaceTimeline(next)) return;
  nleClips.value = next;
  selectNleClip(cloned);
  syncNleUndoCheckpoint(t('studio.stage.cmdCloneClip', { label: c.label }));
}

function deleteClipsByIds(ids: readonly string[]): void {
  const targets = nleClips.value.filter(x => ids.includes(x.id));
  if (!targets.length) return;
  stopTransport();
  const removeIds = new Set<string>();
  for (const c of targets) {
    removeIds.add(c.id);
    if (linkCompanions.value) {
      for (const peer of companionPeersOf(c, nleClips.value)) removeIds.add(peer.id);
    }
  }
  const fallbackTrack = targets[0].track;
  nleClips.value = nleClips.value.filter(x => !removeIds.has(x.id));
  if (hoveredClipId.value && removeIds.has(hoveredClipId.value)) hoveredClipId.value = null;
  const nextPrimary = nleClips.value.find(x => x.track === fallbackTrack)?.id ?? nleClips.value[0]?.id ?? null;
  setClipSelection(nextPrimary ? [nextPrimary] : [], nextPrimary);
  if (nleClips.value.length === 0) {
    nleZoom.value = 1.0;
    store.playheadSmp.value = 0;
  }
  const label = targets.length > 1
    ? t('studio.stage.cmdBatchDelete', { count: targets.length })
    : (removeIds.size > 1 ? t('studio.stage.cmdDeleteGroup', { label: targets[0].label }) : t('studio.stage.cmdDeleteClip', { label: targets[0].label }));
  syncNleUndoCheckpoint(label);
}

function deleteClipById(targetId: string): void {
  deleteClipsByIds([targetId]);
}

function deleteSelectedClip(): void {
  if (selectedClipIds.value.size > 1) {
    deleteClipsByIds([...selectedClipIds.value]);
    return;
  }
  if (!selectedNleClip.value) return;
  deleteClipById(selectedNleClip.value.id);
}

function onNleRulerDown(e: PointerEvent): void {
  stopTransport();
  const el = e.currentTarget as HTMLElement;
  const update = (ev: PointerEvent) => {
    const rect = el.getBoundingClientRect();
    const scale = getCurrentPageScale();
    const lx = (ev.clientX - rect.left) / scale;
    store.playheadSmp.value = nleXToSmp(lx);
  };
  update(e);
  try { el?.setPointerCapture?.(e.pointerId); } catch { /* noop */ }
  const onMove = (ev: PointerEvent) => update(ev);
  const onUp = () => {
    try { el?.releasePointerCapture?.(e.pointerId); } catch { /* noop */ }
    window.removeEventListener('pointermove', onMove);
    window.removeEventListener('pointerup', onUp);
    window.removeEventListener('pointercancel', onUp);
  };
  window.addEventListener('pointermove', onMove);
  window.addEventListener('pointerup', onUp);
  window.addEventListener('pointercancel', onUp);
}

function onNleLanePointerDown(e: PointerEvent): void {
  if (e.button !== 0) return;
  const canvasEl = nleCanvasRef.value;
  if (!canvasEl) {
    onNleRulerDown(e);
    return;
  }
  stopTransport();
  const startClientX = e.clientX;
  const startClientY = e.clientY;
  let draggingMarquee = false;

  const updateMarquee = (ev: PointerEvent) => {
    const scale = getCurrentPageScale();
    const rect = canvasEl.getBoundingClientRect();
    const x1 = (Math.min(startClientX, ev.clientX) - rect.left) / scale;
    const x2 = (Math.max(startClientX, ev.clientX) - rect.left) / scale;
    const y1 = (Math.min(startClientY, ev.clientY) - rect.top) / scale;
    const y2 = (Math.max(startClientY, ev.clientY) - rect.top) / scale;
    marqueeBox.value = { left: x1, top: y1, width: Math.max(1, x2 - x1), height: Math.max(1, y2 - y1) };

    const selLeft = Math.min(startClientX, ev.clientX);
    const selRight = Math.max(startClientX, ev.clientX);
    const selTop = Math.min(startClientY, ev.clientY);
    const selBottom = Math.max(startClientY, ev.clientY);
    const hits: string[] = [];
    for (const el of canvasEl.querySelectorAll<HTMLElement>('.nle-clip[data-clip-id]')) {
      const r = el.getBoundingClientRect();
      if (r.right >= selLeft && r.left <= selRight && r.bottom >= selTop && r.top <= selBottom) {
        const cid = el.dataset.clipId;
        if (cid) hits.push(cid);
      }
    }
    if (hits.length) {
      setClipSelection(hits, hits[0]);
      const primary = nleClips.value.find(c => c.id === hits[0]);
      if (primary) {
        selectedStageTarget.value = primary.track;
        selectedVisualLane.value = primary.visualLane ?? 0;
        focusedAssetId.value = null;
      }
    } else {
      setClipSelection([], null);
    }
  };

  const onMove = (ev: PointerEvent) => {
    if (!draggingMarquee && Math.hypot(ev.clientX - startClientX, ev.clientY - startClientY) < 5) return;
    draggingMarquee = true;
    updateMarquee(ev);
  };
  const cleanup = () => {
    marqueeBox.value = null;
    window.removeEventListener('pointermove', onMove);
    window.removeEventListener('pointerup', onUp);
    window.removeEventListener('pointercancel', onUp);
  };
  const onUp = (ev: PointerEvent) => {
    const wasMarquee = draggingMarquee;
    cleanup();
    if (!wasMarquee) {
      const rect = canvasEl.getBoundingClientRect();
      const lx = (ev.clientX - rect.left) / getCurrentPageScale();
      store.playheadSmp.value = nleXToSmp(lx);
      if (selectedClipIds.value.size > 1) {
        setClipSelection(selectedNleClipId.value ? [selectedNleClipId.value] : []);
      }
    }
  };
  window.addEventListener('pointermove', onMove);
  window.addEventListener('pointerup', onUp);
  window.addEventListener('pointercancel', onUp);
}

const duration = computed(() => Math.max(0, ...nleClips.value.map(c => c.endSmp)));
const snapEnabled = ref(false);
const visibleBeatTicks = computed(() => {
  const grid = beatGrid.value;
  if (!grid || !grid.beatsSmp.length) return [];
  const { start, end } = visibleTimeline.value;
  const strongSet = new Set(grid.strongHitsSmp);
  return grid.beatsSmp
    .filter(smp => smp >= start && smp <= end)
    .map(smp => ({
      smp,
      strong: strongSet.has(smp) || grid.strongHitsSmp.some(h => Math.abs(h - smp) < msToSamples(40)),
    }));
});
function quantize(smp: number) {
  if (beatSnapEnabled.value && beatGrid.value) {
    const beatSnapped = snapSmpToBeatGrid(smp, beatGrid.value);
    if (beatSnapped !== smp) return beatSnapped;
  }
  const frame = SAMPLE_RATE_HZ / store.project.value.settings.fps;
  return snapEnabled.value ? Math.round(Math.round(smp / frame) * frame) : smp;
}
function onTimelineWheel(event: WheelEvent) {
  const element = timelineScroll.value;
  const zoom = event.ctrlKey || event.metaKey;
  if (!element || (!zoom && !event.shiftKey)) return;
  event.preventDefault();

  const mode = event.deltaMode;
  const units = mode === WheelEvent.DOM_DELTA_LINE ? 16 : mode === WheelEvent.DOM_DELTA_PAGE ? element.clientWidth : 1;
  const delta = (zoom ? event.deltaY || event.deltaX : event.deltaX || event.deltaY) * units;
  if (!delta) return;
  if (!zoom) {
    element.scrollLeft += delta;
    return;
  }

  const previous = nleZoom.value;
  const factor = Math.exp(-Math.max(-160, Math.min(160, delta)) * 0.004);
  const next = Math.max(ZOOM_MIN, Math.min(ZOOM_MAX, previous * factor));
  if (next === previous) return;
  const rect = element.getBoundingClientRect();
  const visibleW = Math.max(120, element.clientWidth - TRACK_HDR_W);
  const pointer = Math.max(0, Math.min(visibleW, (event.clientX - rect.left) / getCurrentPageScale() - TRACK_HDR_W));
  const left = (element.scrollLeft + pointer) * next / previous - pointer;
  nleZoom.value = next;
  void nextTick(() => {
    if (timelineScroll.value !== element) return;
    element.scrollLeft = left;
    updateTimelineViewport();
  });
}

const zoomSliderPct = computed<number>({
  get() {
    const clamped = Math.max(ZOOM_MIN, Math.min(ZOOM_MAX, nleZoom.value));
    return Math.max(0, Math.min(100, (Math.log(clamped / ZOOM_MIN) / Math.log(ZOOM_RATIO)) * 100));
  },
  set(pct: number) {
    const clampedPct = Math.max(0, Math.min(100, Number.isFinite(pct) ? pct : 0));
    nleZoom.value = Math.max(ZOOM_MIN, Math.min(ZOOM_MAX, ZOOM_MIN * Math.pow(ZOOM_RATIO, clampedPct / 100)));
  },
});

function fitTimeline() {
  const width = Math.max(240, (timelineScroll.value?.clientWidth ?? 1026) - TRACK_HDR_W);
  nleZoom.value = Math.max(ZOOM_MIN, Math.min(ZOOM_MAX, (width - 36) / (155 * Math.max(.5, nleTotalSec.value))));
}

type UnifiedContextMenuState =
  | { kind: 'clip'; clipId: string; x: number; y: number }
  | { kind: 'keyframe'; target: KeyframedTrackId; lane: number; tSmp: number; x: number; y: number }
  | { kind: 'actor'; target: KeyframedTrackId; lane: number; clipId?: string; x: number; y: number };

const contextMenuState = ref<UnifiedContextMenuState | null>(null);

const contextMenuItems = computed<StageContextMenuItem[]>(() => {
  const state = contextMenuState.value;
  if (!state) return [];
  if (state.kind === 'clip') {
    const clip = nleClips.value.find(c => c.id === state.clipId);
    if (!clip) return [];
    const multiCount = selectedClipIds.value.size > 1 && selectedClipIds.value.has(clip.id) ? selectedClipIds.value.size : 0;
    const items: StageContextMenuItem[] = [
      { id: 'clip:split', label: t('studio.stage.ctx.split'), shortcut: 'B' },
      { id: 'clip:copy', label: t('studio.stage.ctx.copy'), shortcut: 'Ctrl+C' },
      { id: 'clip:paste', label: t('studio.stage.ctx.paste'), shortcut: 'Ctrl+V', disabled: !clipboardClip.value },
      { id: 'clip:clone', label: t('studio.stage.ctx.clone'), shortcut: 'Ctrl+D' },
      { id: 'clip:mute', label: clip.muted ? t('studio.stage.ctx.unmute') : t('studio.stage.ctx.mute'), dividerBefore: true },
    ];
    if (clip.assetId) {
      items.push({ id: 'clip:locate', label: t('studio.stage.ctx.locate') });
    }
    items.push({
      id: 'clip:delete',
      label: multiCount > 1
        ? t('studio.stage.ctx.deleteMulti', { count: multiCount })
        : (linkCompanions.value && companionGroupMap.value.get(clip.id) ? t('studio.stage.ctx.deleteGroup') : t('studio.stage.ctx.deleteOne')),
      shortcut: 'Del',
      danger: true,
      dividerBefore: true,
    });
    return items;
  }
  if (state.kind === 'keyframe') {
    const kf = getLaneKeyframes(state.target, state.lane).find(k => k.t_smp === state.tSmp);
    const activeEase = kf?.ease ?? 'linear';
    return [
      ...easingOptions.value.map((opt, idx) => ({
        id: `kf:ease:${opt.value}`,
        label: t('studio.stage.ctx.easing', { label: opt.label }),
        active: activeEase === opt.value,
        dividerBefore: idx === 0 ? false : undefined,
      })),
      { id: 'kf:delete', label: t('studio.stage.ctx.deleteKf'), shortcut: 'Del', danger: true, dividerBefore: true },
    ];
  }
  const actorVisible = isVisualTrackVisible(state.target, state.lane);
  return [
    { id: 'actor:center-x', label: t('studio.stage.ctx.centerX') },
    { id: 'actor:center-y', label: t('studio.stage.ctx.centerY') },
    { id: 'actor:keyframe', label: t('studio.stage.ctx.addKf'), dividerBefore: true },
    { id: 'actor:reset', label: t('studio.stage.ctx.resetActor') },
    { id: 'actor:toggle-vis', label: actorVisible ? t('studio.stage.ctx.hideLayer') : t('studio.stage.ctx.showLayer'), dividerBefore: true },
  ];
});

function openClipContextMenu(clip: NleClip, event: MouseEvent): void {
  const keepGroup = selectedClipIds.value.size > 1 && selectedClipIds.value.has(clip.id);
  selectNleClip(clip, { keepGroup });
  contextMenuState.value = { kind: 'clip', clipId: clip.id, x: event.clientX, y: event.clientY };
}

function openKeyframeContextMenu(target: KeyframedTrackId, lane: number, kf: TransformKeyframe, event: MouseEvent): void {
  selectedStageTarget.value = target;
  selectedVisualLane.value = lane;
  store.playheadSmp.value = kf.t_smp;
  contextMenuState.value = { kind: 'keyframe', target, lane, tSmp: kf.t_smp, x: event.clientX, y: event.clientY };
}

function openStageActorContextMenu(target: KeyframedTrackId, event: MouseEvent, clipId?: string): void {
  inspectStageActor(target, clipId);
  contextMenuState.value = {
    kind: 'actor',
    target,
    lane: selectedLaneFor(target),
    clipId,
    x: event.clientX,
    y: event.clientY,
  };
}

function closeClipContextMenu(): void {
  contextMenuState.value = null;
}

function runContextMenuItem(id: string): void {
  const state = contextMenuState.value;
  closeClipContextMenu();
  if (!state) return;

  if (state.kind === 'clip') {
    const clip = nleClips.value.find(c => c.id === state.clipId);
    if (!clip) return;
    const keepGroup = selectedClipIds.value.size > 1 && selectedClipIds.value.has(clip.id);
    if (id === 'clip:delete') {
      if (keepGroup) deleteClipsByIds([...selectedClipIds.value]);
      else deleteClipById(clip.id);
      return;
    }
    selectNleClip(clip);
    if (id === 'clip:split') splitAtPlayhead();
    else if (id === 'clip:copy') copySelectedClip();
    else if (id === 'clip:paste') pasteClipboardClip();
    else if (id === 'clip:clone') cloneSelectedClip();
    else if (id === 'clip:mute') editDuetMix(clip, { muted: !clip.muted }, clip.muted ? t('studio.stage.cmdUnmute') : t('studio.stage.cmdMute'));
    else if (id === 'clip:locate' && clip.assetId) focusedAssetId.value = clip.assetId;
    return;
  }

  if (state.kind === 'keyframe') {
    if (id === 'kf:delete') {
      deleteSpecificKeyframe(state.target, state.lane, state.tSmp);
    } else if (id.startsWith('kf:ease:')) {
      setSpecificKeyframeEasing(state.target, state.lane, state.tSmp, id.slice('kf:ease:'.length) as EasingName);
    }
    return;
  }

  const actor = getStageActor(state.target);
  if (id === 'actor:center-x') {
    actor.x = 50;
    commitTransformEdit(state.target, t('studio.stage.cmdCenterX', { target: state.target.toUpperCase() }), state.lane);
  } else if (id === 'actor:center-y') {
    actor.y = 50;
    commitTransformEdit(state.target, t('studio.stage.cmdCenterY', { target: state.target.toUpperCase() }), state.lane);
  } else if (id === 'actor:keyframe') {
    upsertKeyframeAtPlayhead(state.target, undefined, true, state.lane);
  } else if (id === 'actor:reset') {
    resetActorTransform(state.target, state.lane);
  } else if (id === 'actor:toggle-vis') {
    toggleVisualTrackVisible(state.target, state.lane);
  }
}

function onWindowPointerDownForMenu(e: PointerEvent): void {
  if (!contextMenuState.value) return;
  if ((e.target as HTMLElement | null)?.closest('.ss-clip-ctx-menu')) return;
  closeClipContextMenu();
}

function chooseTrack(track: StageTargetId, lane = 0) {
  selectedStageTarget.value = track; focusedAssetId.value = null;
  selectedVisualLane.value = lane;
  const t = store.playheadSmp.value;
  const active = nleClips.value.filter(clip => clip.track === track && (clip.visualLane ?? 0) === lane && clip.startSmp <= t && t < clip.endSmp).at(-1);
  const nextId = active?.id ?? findNearestTrackClip(track, lane)?.id ?? null;
  setClipSelection(nextId ? [nextId] : [], nextId);
  if (isStageAudioTrack(track)) {
    assetAudioTarget.value = track;
    if (!isStageVocalTrack(track) && inspectorAudioTab.value === 'phoneme') {
      inspectorAudioTab.value = 'mix';
    }
  }
}
function canOpenClipInArranger(clip: NleClip | null | undefined): boolean {
  if (!clip) return false;
  if (clip.arrangerOrigin && store.project.value.arrangements?.[clip.arrangerOrigin.clipId]) return true;
  if (stagePhrase(clip)) return true;
  const media = clip.assetId ? sessionMedia.get(clip.assetId) : undefined;
  return Boolean(clip.m27RowsPa?.length || media?.transferred?.rowsPa?.length);
}

function openAlignedArranger(phraseId: string): void {
  const selected=selectedNleClip.value;
  const originAudio=selected?.linkedAudioId ? nleClips.value.find(c=>c.id===selected.linkedAudioId) : selected;
  if(originAudio?.arrangerOrigin && store.project.value.arrangements?.[originAudio.arrangerOrigin.clipId]) {
    arrangerReturn.value=originAudio.arrangerOrigin;
    arrangerSource.value=null;
    store.studioTab.value='arranger';
    return;
  }
  if (!store.project.value.clips[phraseId]) return;
  pendingPianoPitch.value = null;
  arrangerSource.value = phraseId;
  const selection = focusedAsset.value ? null : selectedNleClip.value;
  const linked = selection && nleClips.value.find(item => item.id === selection.linkedAudioId);
  const audio = selection && isStageVocalTrack(selection.track) ? selection : linked;
  const origin = audio && isStageVocalTrack(audio.track) && stagePhrase(audio)?.id === phraseId ? audio : null;
  arrangerStageOrigin.value = origin ? { projectId: store.project.value.id, clipId: origin.id } : null;
  if (origin && isStageVocalTrack(origin.track)) arrangerStageTarget.value = origin.track;
  store.studioTab.value = 'arranger';
}

function sendStageClipOrAssetToArranger(clip?: NleClip | null, asset?: StudioAssetItem | null): void {
  if (clip?.arrangerOrigin && store.project.value.arrangements?.[clip.arrangerOrigin.clipId]) {
    arrangerReturn.value=clip.arrangerOrigin;
    arrangerSource.value=null;
    store.studioTab.value='arranger';
    return;
  }
  if (asset) {
    if (focusedPhraseSource.value && store.project.value.clips[focusedPhraseSource.value]) {
      openAlignedArranger(focusedPhraseSource.value);
      return;
    }
    const media = sessionMedia.get(asset.id);
    if (media?.audio && media.transferred?.rowsPa?.length) {
      pendingPianoPitch.value = null;
      arrangerStageTarget.value = isStageVocalTrack(assetAudioTarget.value) ? assetAudioTarget.value : 'a1';
      sendWorkspaceAudio('arranger', {
        file: audioBufferFile(media.audio, asset.name),
        label: asset.name,
        frames: media.transferred.frames,
        m27RowsPa: media.transferred.rowsPa,
        sourceKind: 'audio-reconstruct',
      });
    }
    return;
  }
  if (!clip) return;
  const phrase = stagePhrase(clip);
  if (phrase) {
    openAlignedArranger(phrase.id);
    return;
  }
  const media = clip.assetId ? sessionMedia.get(clip.assetId) : undefined;
  const v1Peer = nleClips.value.find(c => c.track === 'v1' && companionOf(c, clip));
  const rows = clip.m27RowsPa ?? v1Peer?.m27RowsPa ?? media?.transferred?.rowsPa;
  const frames = clip.poseFrames ?? v1Peer?.poseFrames ?? media?.transferred?.frames;
  if (!rows?.length) return;
  const frameRateSmp = SAMPLE_RATE_HZ / 50;
  const startFrame = Math.floor(clip.sourceStartSmp / frameRateSmp);
  const endFrame = Math.ceil((clip.sourceStartSmp + (clip.endSmp - clip.startSmp)) / frameRateSmp);
  const slicedRows = rows.slice(Math.max(0, startFrame), Math.min(rows.length, endFrame));
  const availableAudioLen = media?.audio ? Math.min(clip.endSmp - clip.startSmp, media.audio.length - clip.sourceStartSmp) : 0;
  const dummyBuf = media?.audio && availableAudioLen > 0
    ? copyStageAudio(media.audio, clip.sourceStartSmp, availableAudioLen)
    : new AudioBuffer({ numberOfChannels: 1, length: Math.max(960, clip.endSmp - clip.startSmp), sampleRate: SAMPLE_RATE_HZ });
  pendingPianoPitch.value = null;
  if (isStageVocalTrack(clip.track)) arrangerStageTarget.value = clip.track;
  arrangerStageOrigin.value = isStageVocalTrack(clip.track) ? { projectId: store.project.value.id, clipId: clip.id } : null;
  sendWorkspaceAudio('arranger', {
    file: audioBufferFile(dummyBuf, clip.label),
    label: clip.label,
    frames,
    m27RowsPa: slicedRows,
    sourceKind: 'audio-reconstruct',
  });
}
function inspectStageActor(track: StageTargetId, clipId?: string) {
  const clip = clipId ? nleClips.value.find(item => item.id === clipId) : activeClipsByTrack.value[track];
  if (clip) selectNleClip(clip);
  else chooseTrack(track);
}
const transportBusy = ref(false);
const renderingStageVoice = ref(false);
let transportRaf = 0, playVersion = 0;
let transportController: AbortController | undefined;
let scheduledAudio: AudioBufferSourceNode[] = [];
function stopTransport() {
  playVersion++;
  transportController?.abort();
  transportController = undefined;
  cancelAnimationFrame(transportRaf);
  for (const node of scheduledAudio) { try { node.stop(); } catch { /* already ended */ } node.disconnect(); }
  scheduledAudio = []; transportBusy.value = false;
  if (transportRunning.value) store.isPlaying.value = false;
  transportRunning.value = false;
  transportFocus.value = null;
}

const selectedStageVoice = computed(() => {
  const selected = selectedNleClip.value;
  if (!selected || isStageVocalTrack(selected.track)) return selected;
  if (selected.track !== 'v1') return null;
  return nleClips.value.find(clip => isStageVocalTrack(clip.track) && companionOf(selected, clip)) ?? null;
});

const sendingStageVoice = ref(false);
async function sendStageVoiceToAnnotation() {
  const selection = selectedNleClip.value;
  const clip = selectedStageVoice.value;
  if (!selection || !clip || !isStageVocalTrack(clip.track) || sendingStageVoice.value) return;
  const project = store.project.value;
  const phrase = stagePhrase(clip);
  const voice = voiceForStageClip(clip);
  const playhead = store.playheadSmp.value;
  const focus = selection.startSmp <= playhead && playhead < selection.endSmp
    ? selection.sourceStartSmp + playhead - selection.startSmp - clip.sourceStartSmp : 0;
  stopTransport();
  sendingStageVoice.value = true;
  try {
    const { buffer, sourceOriginSmp, motion } = await stageSoundForClip(store, clip);
    if (!stageMounted || project !== store.project.value || selection.id !== selectedNleClip.value?.id) return;
    const length = clip.endSmp - clip.startSmp;
    const audioOffset = Math.max(0, clip.sourceStartSmp - sourceOriginSmp);
    const audio = copyStageAudio(buffer, audioOffset, length);
    const mediaTrack = clip.assetId ? sessionMedia.get(clip.assetId)?.transferred : undefined;
    const poseClip = selection.track === 'v1' ? selection
      : nleClips.value.find(item => item.track === 'v1' && companionOf(item, clip));
    const poseLength = motion?.sourceLengthSmp ?? poseClip?.sourceLength ?? clip.sourceLength ?? buffer.length;
    const poseOffset = motion ? audioOffset :
      Math.max(0, (poseClip ? poseClip.sourceStartSmp + clip.startSmp - poseClip.startSmp : clip.sourceStartSmp) - (phrase?.start_smp ?? 0));
    const frames = cropStageFrames(motion?.frames ?? poseClip?.poseFrames ?? clip.poseFrames ?? mediaTrack?.frames, poseOffset, length, poseLength);
    const rows = motion?.m27RowsPa ?? poseClip?.m27RowsPa ?? clip.m27RowsPa ?? mediaTrack?.rowsPa;
    const rowsStart = Math.floor(poseOffset / (SAMPLE_RATE_HZ / 50));
    const rowsEnd = Math.ceil((poseOffset + length) / (SAMPLE_RATE_HZ / 50));
    const scopedClip = phrase ? { ...cropStagePhrase(phrase, clip.sourceStartSmp, length), voice_id: voice?.id ?? phrase.voice_id } :
      voice ? { id: crypto.randomUUID(), kind: 'audio' as const, voice_id: voice.id, start_smp: 0, end_smp: length,
        syllable_order: [], syllables: {} } : undefined;
    sendWorkspaceAudio('annotation', {
      file: audioBufferFile(audio, clip.label), label: clip.label, clip: scopedClip, frames,
      annotationFocusSmp: Math.max(0, Math.min(length - 1, focus)),
      m27RowsPa: rows?.slice(rowsStart, rowsEnd), stageAudioTrack: clip.track,
      sourceKind: resolveNleClipSourceKind(clip),
      stageOrigin: { projectId: project.id, clipId: clip.id, referenceClipId: store.activeClipId.value, referenceVoiceId: store.activeVoiceId.value },
    });
  } catch (error) {
    store.pushToast(error instanceof Error ? error.message : t('studio.stage.errSendVoice'), 'warning');
  } finally {
    sendingStageVoice.value = false;
  }
}
async function renderStageVoice() {
  const clip = selectedNleClip.value;
  const original = store.project.value;
  const phrase = clip ? stagePhrase(clip) : null;
  if (!clip || !phrase || !isStageVocalTrack(clip.track) || renderingStageVoice.value) return;
  stopTransport();
  renderingStageVoice.value = true;
  const mode = voiceRenderMode.value;
  try {
    const { buffer: sound, sourceOriginSmp, motion } = await stageSoundForClip(store, clip, true);
    if (original !== store.project.value || mode !== voiceRenderMode.value) return;
    const sourceStartSmp = Math.max(0, clip.sourceStartSmp - sourceOriginSmp);
    const size = Math.round(sound.duration*SAMPLE_RATE_HZ);
    if (sourceStartSmp+clip.endSmp-clip.startSmp > size) {
      store.pushToast(t('studio.stage.toastSynthShorter'),'warning');
      return;
    }
    const name = clip.label + ' · ' + voiceRenderLabels[mode] + '.wav';
    const bytes = audioBufferFile(sound,name);
    const digest = new Uint8Array(await crypto.subtle.digest('SHA-256',await bytes.arrayBuffer()));
    if (original !== store.project.value || mode !== voiceRenderMode.value) return;
    const hash = Array.from(digest,value=>value.toString(16).padStart(2,'0')).join('');
    const id = 'media_' + hash;
    const project:VcProject = JSON.parse(JSON.stringify(original));
    if (!project.assets[id]) project.asset_order.push(id);
    project.assets[id] = { id, kind:'audio', path:name, duration_smp:size,
      sha256:hash, role:'studio_synthesis' };
    const timeline = nleClips.value.map(item => item.id === clip.id
      ? { ...item, assetId: id, sourceStartSmp, sourceLength: size,
        ...(motion ? { poseFrames: motion.frames, m27RowsPa: motion.m27RowsPa } : {}) }
      : item);
    const layer = stageLayer(project,'v0');
    if (!layer) return;
    layer.keys = { ...layer.keys,nle_meta:timelineKeys(timeline) };
    if (!sessionMedia.has(id)) sessionMedia.set(id, { audio: sound, url: URL.createObjectURL(bytes),
      transferred: motion ? { frames: motion.frames, rowsPa: motion.m27RowsPa ?? [] } : undefined });
    const moved = store.executeCommand({ type:'project.replace',label:t('studio.stage.cmdCommitSynth', { label: clip.label }),payload:{project} });
    if (moved.ok) store.pushToast(t('studio.stage.toastWroteSynth', { mode: voiceRenderLabels[mode] }),'success');
  } catch (error) {
    store.pushToast(error instanceof Error ? error.message : t('studio.stage.errSynthVoice'), 'warning');
  } finally {
    renderingStageVoice.value = false;
  }
}
async function toggleStagePlay(focus?: NleClip) {
  if (transportRunning.value || transportBusy.value) { stopTransport(); return; }
  if (!duration.value) return;
  mediaBinRef.value?.stopPreview();
  store.stopPlayback();
  if (focus) {
    store.playheadSmp.value = focus.startSmp;
    transportFocus.value = focus;
  }
  const version = ++playVersion;
  const controller = new AbortController();
  transportController = controller;
  transportBusy.value = true;
  try {
    const context = studioAudioContext();
    await context.resume();
    if (version !== playVersion) return;
    const project = store.project.value;
    const mixed = focus ? [{ ...focus, muted: false }] : mixStageTrackSettings(project, nleClips.value);
    const start = focus?.startSmp ?? (store.playheadSmp.value >= Math.max(0, duration.value - msToSamples(40)) ? 0 : store.playheadSmp.value);
    const end = focus?.endSmp ?? duration.value;
    // Check linkage up front so a missing clip neither blocks the other tracks nor waits behind a long re-render.
    const missingAudio = stageAudioIssues(project, store.activeClipId.value, mixed);
    if (focus && missingAudio.length) throw new Error(stageAudioIssueMessage(missingAudio[0]));
    if (missingAudio.length) {
      store.pushToast(t('studio.stageAudio.playbackSkippedMissing', {
        count: missingAudio.length, labels: stageAudioIssueLabels(missingAudio),
      }), 'warning', 6000);
    }
    const parts = await prepareStageAudio(store, project, store.activeClipId.value, mixed, start, controller.signal,
      { skipClipIds: new Set(missingAudio.map(issue => issue.clipId)) });
    if (version !== playVersion) return;
    const origin = context.currentTime + .025;
    scheduledAudio = scheduleStageAudio(context, context.destination, parts, origin, start);
    transportRunning.value = true; store.isPlaying.value = true;
    const tick = () => {
      if (version !== playVersion || !store.isPlaying.value) { stopTransport(); return; }
      const t = start + Math.round(Math.max(0, context.currentTime - origin) * SAMPLE_RATE_HZ);
      store.playheadSmp.value = Math.min(end, t);
      const scrollEl = timelineScroll.value;
      if (scrollEl) {
        const visibleW = Math.max(160, scrollEl.clientWidth - TRACK_HDR_W);
        const px = smpToNleX(store.playheadSmp.value);
        if (px > scrollEl.scrollLeft + visibleW - 44 || px < scrollEl.scrollLeft) {
          scrollEl.scrollLeft = Math.max(0, px - visibleW * 0.22);
        }
      }
      if (t >= end) { stopTransport(); return; }
      transportRaf = requestAnimationFrame(tick);
    };
    tick();
  } catch (e) {
    if (version === playVersion) {
      stopTransport();
      store.pushToast(e instanceof Error ? e.message : t('studio.stage.errPlayFailed'), 'warning');
    }
  }
  finally { if (version === playVersion) transportBusy.value = false; }
}
function seek(t: number) { stopTransport(); store.playheadSmp.value = Math.max(0, Math.min(duration.value, t)); }
function step(frames: number) { seek(store.playheadSmp.value + Math.round(frames * SAMPLE_RATE_HZ / store.project.value.settings.fps)); }
watch([store.playheadSmp, selectedStageTarget, selectedVisualLane], syncAllActorTransformsFromPlayhead);
watch([voiceRenderMode, synthesisGainMode, store.computeDevice], () => {
  if (transportRunning.value || transportBusy.value) stopTransport();
});

watch(
  [layerKeyframes, subLaneKeyframes],
  () => {
    syncAllActorTransformsFromPlayhead();
  },
  { deep: true },
);

watch(
  [store.project, store.activeClipId],
  () => {
    stopTransport();
    nleClips.value = readTimeline(store.project.value, store.activeClipId.value);
    if (!nleClips.value.length) store.playheadSmp.value = 0;
    setClipSelection([...selectedClipIds.value], selectedNleClipId.value);
    if (!selectedNleClip.value) chooseTrack(selectedStageTarget.value, selectedVisualLane.value);
    hydrateLayersFromProject();
  },
);

watch(
  workspaceTransferVersion,
  () => {
    if (stageMounted && store.activeWorkspace.value === 'studio' && store.studioTab.value === 'stage') {
      void receiveWorkspaceAudio();
    }
  },
);

watch(
  () => selectedA1Entry.value?.seg.id,
  () => {
    a1DurDraftMs.value = null;
  },
);

function isStageShortcutBlocked(): boolean {
  return store.activeOverlay.value !== 'none'
    || Boolean(store.exportModalWorkspace.value)
    || Boolean(store.activeModuleGuide.value)
    || store.referencesModalOpen.value
    || store.styleLabOpen.value
    || Boolean(document.querySelector('[role="dialog"], .export-modal-mask'));
}

function toggleSelectedAudioTrackFlag(flag: 'muted' | 'solo'): void {
  const row = selectedAudioTrackSettings.value
    ?? audioTrackSettings.value.find(t => t.id === (activeVocalNleClip.value?.track ?? 'a1'))
    ?? audioTrackSettings.value[0];
  if (!row) return;
  const nextVal = flag === 'muted' ? !row.muted : !row.solo;
  configureStageTrack(row.id, { [flag]: nextVal });
  store.pushToast(
    nextVal
      ? (flag === 'muted' ? t('studio.stage.toastTrackMuted', { label: audioTrackLabel(row) }) : t('studio.stage.toastTrackSoloOn', { label: audioTrackLabel(row) }))
      : (flag === 'muted' ? t('studio.stage.toastTrackUnmuted', { label: audioTrackLabel(row) }) : t('studio.stage.toastTrackSoloOff', { label: audioTrackLabel(row) })),
    'info',
    1500,
  );
}

function onKeyDown(e: KeyboardEvent): void {
  const target = e.target as HTMLElement | null;
  if (
    e.isComposing
    || e.keyCode === 229
    || target?.closest('input,textarea,select,[contenteditable="true"],[role="dialog"],.ai-drawer')
    || isStageShortcutBlocked()
  ) return;

  if (e.key === 'Escape') {
    if (contextMenuState.value) {
      e.preventDefault();
      closeClipContextMenu();
      return;
    }
    if (selectedClipIds.value.size > 1) {
      e.preventDefault();
      setClipSelection(selectedNleClipId.value ? [selectedNleClipId.value] : []);
      return;
    }
  }

  if (e.code === 'Space' && !e.altKey && !e.ctrlKey && !e.metaKey) {
    if (target?.closest('button')) return;
    e.preventDefault(); e.stopImmediatePropagation(); void toggleStagePlay(); return;
  }
  if (!e.ctrlKey && !e.metaKey && !e.altKey && (e.key === 'ArrowRight' || e.key === 'ArrowLeft')) {
    if (target?.closest('[role="separator"], .split-pane-handle, .stage-actor')) return;
    e.preventDefault(); step((e.shiftKey ? 5 : 1) * (e.key === 'ArrowRight' ? 1 : -1)); return;
  }
  if (e.altKey) return;
  const mod = e.ctrlKey || e.metaKey;
  const lower = e.key.toLowerCase();

  if (!mod && ['Home', 'End', '=', '-', String.fromCharCode(92)].includes(e.key)) {
    e.preventDefault();
    if (e.key === 'Home' || e.key === 'End') seek(e.key === 'Home' ? 0 : duration.value);
    else if (e.key === '=' || e.key === '-') nleZoom.value = Math.max(ZOOM_MIN, Math.min(ZOOM_MAX, nleZoom.value * (e.key === '=' ? 1.2 : 1 / 1.2)));
    else fitTimeline();
    return;
  }
  if (!mod && lower === 'n') {
    e.preventDefault();
    magneticSnapEnabled.value = !magneticSnapEnabled.value;
    store.pushToast(magneticSnapEnabled.value ? t('studio.stage.toastSnapOn') : t('studio.stage.toastSnapOff'), 'info', 1400);
    return;
  }
  if (!mod && lower === 'm') {
    e.preventDefault();
    toggleSelectedAudioTrackFlag('muted');
    return;
  }
  if (!mod && lower === 's') {
    e.preventDefault();
    toggleSelectedAudioTrackFlag('solo');
    return;
  }
  if (!mod && lower === 'j') {
    e.preventDefault();
    step(-5);
    return;
  }
  if (!mod && lower === 'k') {
    e.preventDefault();
    stopTransport();
    return;
  }
  if (!mod && lower === 'l') {
    e.preventDefault();
    if (!transportRunning.value && !transportBusy.value) void toggleStagePlay();
    return;
  }

  const inMediaBin = Boolean(target?.closest('.ss-media'));
  const inRightInspector = Boolean(target?.closest('.ss-right'));
  if (!mod && lower === 'b') {
    e.preventDefault();
    splitAtPlayhead();
  } else if (mod && lower === 'c' && !inRightInspector && selectedNleClip.value) {
    e.preventDefault(); copySelectedClip();
  } else if (mod && lower === 'v' && !inRightInspector && clipboardClip.value) {
    e.preventDefault(); pasteClipboardClip();
  } else if (mod && lower === 'd' && !inRightInspector && selectedNleClip.value) {
    e.preventDefault(); cloneSelectedClip();
  } else if (e.key === 'Delete' || e.key === 'Backspace') {
    if (inMediaBin && focusedAssetId.value) {
      e.preventDefault();
      removeSelectedAsset();
    } else if (!inRightInspector && (selectedClipIds.value.size > 0 || selectedNleClipId.value)) {
      e.preventDefault();
      deleteSelectedClip();
    }
  }
}


watch(
  [ptbPresetsVersion, selectedTrackSpeaker],
  ([, spk], [, prevSpk]) => {
    if (spk !== prevSpk) {
      void preloadPtbIpaPresets(spk);
    }
    const active = activeA1Segment.value;
    if (active) {
      const pose = resolveSegmentTractParams(active.seg, spk);
      const extras = extractSegmentExtras(active.seg, spk);
      store.currentTractParams.value = { ...pose };
      store.currentTractExtras.value = cloneTractExtras(extras);
    }
  },
);

let stageKeyListenerBound = false;
function bindStageListeners(): void {
  if (stageKeyListenerBound) return;
  stageKeyListenerBound = true;
  window.addEventListener('keydown', onKeyDown, true);
  window.addEventListener('pointerdown', onWindowPointerDownForMenu, true);
  window.addEventListener('vocalcut:tour-action', handleStageTourAction);
}
function unbindStageListeners(): void {
  if (!stageKeyListenerBound) return;
  stageKeyListenerBound = false;
  window.removeEventListener('keydown', onKeyDown, true);
  window.removeEventListener('pointerdown', onWindowPointerDownForMenu, true);
  window.removeEventListener('vocalcut:tour-action', handleStageTourAction);
  closeClipContextMenu();
}

onMounted(() => {
  if (!nleClips.value.length && store.playheadSmp.value > 0) {
    store.playheadSmp.value = 0;
  }
  void receiveWorkspaceAudio();
  if (timelineScroll.value) timelineResizeObserver.observe(timelineScroll.value);
  updateTimelineViewport();
  void preloadPtbIpaPresets(activeSpeaker.value);
  hydrateLayersFromProject();
  void nextTick(fitTimeline);
  bindStageListeners();
});

onActivated(() => {
  stageMounted = true;
  bindStageListeners();
  nleClips.value = readTimeline(store.project.value, store.activeClipId.value);
  hydrateLayersFromProject();
  void receiveWorkspaceAudio();
  updateTimelineViewport();
  stageRevision++;
  queueStageCanvas();
});

onDeactivated(() => {
  stopTransport();
  mediaBinRef.value?.stopPreview();
  unbindStageListeners();
  cancelAnimationFrame(stageDrawRaf);
  stageDrawRaf = 0;
});

let stageTourAbort: AbortController | null = null;
async function handleStageTourAction(e: Event): Promise<void> {
  const detail = (e as CustomEvent<{ actionId?: string; done?: (ok?: boolean) => void }>).detail;
  const actionId = detail?.actionId;
  if (!actionId) return;

  if (actionId === 'stage-preview-cinema') {
    chooseTrack('v0');
    commitCinemaFx({ look: 'aurora', gridFloor: true, camera: 'slow-push-in', vignette: 0.25 }, t('studio.stage.cmdTourAurora'));
    store.pushToast(t('studio.stage.toastTourAurora'), 'success', 2800);
    detail?.done?.(true);
    return;
  }

  if (actionId === 'stage-focus-v1') {
    chooseTrack('v1');
    store.pushToast(t('studio.stage.toastTourV1'), 'info', 2600);
    detail?.done?.(true);
    return;
  }

  if (actionId === 'stage-focus-v3') {
    chooseTrack('v3');
    store.pushToast(t('studio.stage.toastTourV3'), 'info', 2600);
    detail?.done?.(true);
    return;
  }

  if (actionId !== 'stage-load-demo') return;
  const slot = ONBOARDING_AUDIO_SLOTS.zh_spk_a;
  stageTourAbort?.abort();
  stageTourAbort = new AbortController();
  const res = await fetchOnboardingAudioFile(slot.relativeUrl, slot.filename, stageTourAbort.signal);
  if (!stageMounted || stageTourAbort.signal.aborted) return;
  if (!res.ok) {
    if (res.reason === 'missing') {
      store.pushToast(
        t('studio.stage.toastDemoMissing', { url: slot.relativeUrl }),
        'info',
        3600,
      );
    } else {
      store.pushToast(t('studio.stage.toastDemoFailed'), 'warning', 2800);
    }
    detail?.done?.(false);
    return;
  }
  await ingestStudioFiles([res.file]);
  store.pushToast(t('studio.stage.toastDemoLoaded', { label: slot.label }), 'success', 3000);
  detail?.done?.(true);
}

watch(() => store.project.value.id, (id) => {
  pruneSessionMedia(store.getRestorableAssetIds());
  pruneDuetScenes(id);
});

onBeforeUnmount(() => {
  stageMounted = false;
  timelineResizeObserver.disconnect();
  cancelAnimationFrame(timelineViewportRaf);
  cancelAnimationFrame(stageDrawRaf);
  stopTransport();
  mediaBinRef.value?.stopPreview();
  disposeStageTract3D();
  releaseStageVideoCache();
  pruneSessionMedia(store.getRestorableAssetIds());
  unbindStageListeners();
  if (titleLocateTimer) {
    clearTimeout(titleLocateTimer);
    titleLocateTimer = null;
  }
  stageTourAbort?.abort();
  stageTourAbort = null;
});
</script>

<template>
  <div class="ss-shell">
    <header class="ss-commandbar" data-tour="stage-export">
      <div class="sequence-identity"><IconSvg name="timeline" :size="17" /><strong>{{ store.project.value.name }}</strong></div>
      <span class="ss-format mono">{{ store.project.value.settings.size_px.join(' × ') }} <i/> {{ store.project.value.settings.fps }} fps</span>
      <button
        type="button"
        class="btn xs"
        data-tour="stage-directory-btn"
        :class="{ active: directoryOpen }"
        :aria-pressed="directoryOpen"
        :title="t('studio.stage.ui.toggleDirTitle')"
        @click="directoryOpen = !directoryOpen"
      >
        <IconSvg name="folder" :size="13" />
        <span>{{ t('studio.stage.ui.localDir') }}</span>
      </button>
      <div class="ss-title-field">
        <label class="ss-title-label" for="ss-stage-title-input">{{ t('studio.stage.ui.stageTitle') }}</label>
        <input
          id="ss-stage-title-input"
          ref="topTitleInputRef"
          class="inp ss-title-input"
          :class="{ 'is-locate-flash': titleLocateFlash === 'top' }"
          type="text"
          maxlength="24"
          :placeholder="t('studio.stage.ui.stageTitlePlaceholder')"
          :aria-label="t('studio.stage.ui.stageTitleAria')"
          :title="t('studio.stage.ui.stageTitleTooltip')"
          :value="cinemaFx.lookTitle"
          @input="onStageTitleInput"
          @change="onStageTitleCommit"
          @keydown.enter="($event.target as HTMLInputElement).blur()"
        />
        <button
          v-if="cinemaFx.lookTitle.trim()"
          type="button"
          class="btn xs icon-only"
          :aria-label="t('studio.stage.ui.clearTitleAria')"
          :title="t('studio.stage.ui.clearTitleTooltip')"
          @click="clearStageTitle"
        >
          <IconSvg name="close" :size="11" />
        </button>
      </div>
      <div class="ss-toolbar-spacer"/>
      <VoiceRenderSelect />
      <button type="button" class="btn primary sm" @click="store.openExportModal('studio')"><IconSvg name="download" :size="13" />{{ t('studio.stage.ui.export') }}</button>
      <span data-tour="stage-guide-btn"><ModuleGuideButton module-id="stage" size="sm" /></span>
      <input
        ref="fileInputRef"
        type="file"
        multiple
        :accept="`${STUDIO_AUDIO_ONLY_EXTENSIONS.map((e) => '.' + e).join(',')},audio/*,.TextGrid,.png,.gif,.jpg,.jpeg,.webp,.mp4,.webm,.mov,.jianpu,.txt,.vcproj,.ptb-duet`"
        class="hidden"
        @change="importFromPicker"
      />
      <input
        ref="videoInputRef"
        type="file"
        accept="video/mp4,video/webm,video/quicktime"
        class="hidden"
        @change="(e) => { const f = (e.target as HTMLInputElement).files?.[0]; if (f) void replaceBackground(f); }"
      />
      <input ref="dirInputRef" type="file" webkitdirectory multiple class="hidden" @change="chooseFallbackDirectory" />
    </header>

    <div class="ss-body-row">
      <aside v-if="directoryOpen" class="panel ss-directory" data-tour="stage-directory" :aria-label="t('studio.stage.ui.localDir')" :style="{ width: `${directoryW}px` }">
        <div class="p-head">
          <strong><IconSvg name="folder" :size="14" />{{ t('studio.stage.ui.localDir') }}</strong>
          <div class="asset-header-actions">
            <button v-if="directoryRoot" type="button" class="btn xs icon-only" :aria-label="t('studio.stage.ui.switchFolder')" :title="t('studio.stage.ui.switchFolder')"
              :disabled="directoryOpening || projectLoading" @click="browseLocalDirectory"><IconSvg name="folder-open" :size="14" /></button>
            <button type="button" class="btn xs icon-only" :aria-label="t('studio.stage.ui.collapseDir')" :title="t('studio.stage.ui.collapseDir')"
              @click="directoryOpen = false"><IconSvg name="close" :size="12" /></button>
          </div>
        </div>
        <StudioDirectoryBrowser v-if="directoryRoot" :root="directoryRoot" :disabled="projectLoading"
          @drag="draggedDirectoryFile = $event" @ingest="file => ingestStudioFiles([file])" @ingest-many="files => ingestStudioFiles(files)" @close="closeDirectory" />
        <div v-else class="ss-directory-empty">
          <button type="button" class="btn xs" :disabled="directoryOpening || projectLoading" @click="browseLocalDirectory">
            <IconSvg name="folder-open" :size="14" />{{ t('studio.stage.ui.openFolder') }}
          </button>
        </div>
      </aside>
      <SplitPane v-if="directoryOpen" v-model="directoryW" direction="vertical" :min="160" :max="420" :default-value="200" storage-key="studio-directory" :title="t('studio.stage.ui.resizeDirWidth')" />

      <StageMediaBin
        ref="mediaBinRef"
        :width="mediaW"
        :assets="assets"
        :focused-asset-id="focusedAssetId"
        :asset-use-counts="assetUseCounts"
        :project-loading="projectLoading"
        :denoise-busy="denoiseBusy"
        :drop-active="assetDropActive"
        @pick-files="fileInputRef?.click()"
        @remove-selected="removeSelectedAsset"
        @select="onAssetClick"
        @insert="asset => appendAsset(asset)"
        @locate-usage="locateAssetUsage"
        @denoise="denoiseAsset"
        @drag-over="dragOverMediaBin"
        @drag-leave="leaveMediaBin"
        @drop-files="dropOnMediaBin"
      />

      <SplitPane v-model="mediaW" direction="vertical" :min="190" :max="540" :default-value="268" storage-key="studio-left" :title="t('studio.stage.ui.resizeMediaWidth')" />

      <StageMonitor
        ref="stageMonitorRef"
        v-model:show-safe-margin="showSafeMargin"
        :shared-scene="sharedScene"
        :scene-error="sceneError"
        :is-v0-visible="isV0StageVisible"
        :is-v1-visible="isV1StageVisible"
        :is-v2-visible="isV2StageVisible"
        :active-video="activeVideo"
        :active-video-time-smp="activeVideoTimeSmp"
        :active-sprite="activeSprite"
        :v0-opacity="v0Video.opacity"
        :v0-scale="v0Video.scale"
        :v0-muted="v0Video.muted"
        :v1-tract="v1Tract"
        :v2-sprite="v2Sprite"
        :v3-sub="v3Sub"
        :selected-stage-target="selectedStageTarget"
        :selected-nle-clip-id="selectedNleClipId"
        :tract-bounds="tractBounds"
        :subtitle-bounds="subtitleBounds"
        :title-bounds="titleBounds"
        :tract-label-for-clip="tractLabelForClip"
        :active-v1-ipa="activeV1Pose.segment?.ipa"
        :resizing-target="resizingTarget"
        :playhead-smp="store.playheadSmp.value"
        :duration-smp="duration"
        :transport-running="transportRunning"
        :transport-busy="transportBusy"
        :transport-focus="transportFocus"
        :importing-arrangement="importingArrangement"
        :snap-guides="stageSnapGuides"
        @backdrop-click="onStageBackdropClick"
        @actor-drag="startStageActorDrag"
        @actor-resize="startStageActorResize"
        @actor-context-menu="openStageActorContextMenu"
        @actor-nudge="nudgeStageActor"
        @subtitle-dbl-click="onStageSubtitleDblClick"
        @title-click="onStageTitleLocate"
        @video-frame="onStageVideoFrame"
        @seek="seek"
        @step="step"
        @toggle-play="toggleStagePlay()"
      />

      <SplitPane v-model="rightW" direction="vertical" invert :min="220" :max="540" :default-value="276" storage-key="studio-right" />

      <!-- RIGHT PROPERTY INSPECTOR (Organized with .seg.control-seg sub-tabs) -->
      <aside class="panel ss-right" data-tour="stage-inspector" :style="{ width: `${rightW}px` }">
        <div class="p-head">
          <strong><IconSvg name="sliders" :size="14" />{{ t('studio.stage.ui.inspectorTitle') }}</strong>
          <span class="mono inspector-track">{{ focusedAsset ? assetKinds[focusedAsset.kind] : selectedStageTarget.toUpperCase() }}</span>
        </div>
        <div class="p-body ss-insp-body">
          <template v-if="focusedAsset">
            <h3 class="inspect-title">{{ focusedAsset.name }}</h3>
            <AudioFormatExport v-if="focusedAsset.kind === 'audio'" :key="focusedAsset.id" :asset-id="focusedAsset.id" :label="focusedAsset.name" />
            <p class="muted">{{ focusedAsset.detail }}</p>
            <pre v-if="focusedAsset.kind === 'jianpu'" class="ss-jp-preview mono">{{ focusedAsset.content }}</pre>
            <img v-if="focusedAsset.kind === 'sprite' && focusedAsset.url" class="source-preview" :src="focusedAsset.url" :alt="focusedAsset.name" />
            <video v-else-if="focusedAsset.kind === 'video' && focusedAsset.url" class="source-preview" controls :src="focusedAsset.url" />
            <audio v-else-if="focusedAsset.kind === 'audio' && focusedAsset.url" class="source-preview" controls :src="focusedAsset.url" />
            <div v-if="focusedAsset.kind === 'audio'" class="stage-track-setting">
              <span>{{ t('studio.stage.ui.insertAudioTrack') }}</span>
              <CustomSelect
                :model-value="assetAudioTarget"
                :options="audioTrackOptions"
                size="sm"
                :aria-label="t('studio.stage.ui.insertAudioTrack')"
                @update:model-value="v => { assetAudioTarget = String(v) as StageAudioTrack; }"
              />
            </div>
            <button v-if="focusedAsset.kind !== 'jianpu'" type="button" class="btn sm primary" :disabled="!focusedAsset.url" @click="appendAsset(focusedAsset)"><IconSvg name="plus" :size="13"/>{{ t('studio.stage.ui.insertAtPlayhead') }}</button>
            <button v-else type="button" class="btn sm" @click="store.studioTab.value = 'arranger'">{{ t('studio.stage.ui.openArranger') }}</button>
            <button v-if="focusedAsset.kind === 'audio' && (focusedPhraseSource || sessionMedia.get(focusedAsset.id)?.transferred?.rowsPa?.length)" type="button" class="btn sm"
              @click="sendStageClipOrAssetToArranger(null, focusedAsset)">{{ t('studio.stage.ui.openArranger') }}</button>
          </template>
          <template v-else>
            <div class="inspect-selection">
              <div class="inspect-sel-meta">
                <small>{{ selectedTrackName }}</small>
                <span
                  v-if="selectedNleClip && clipSourceKindMap.get(selectedNleClip.id)"
                  class="asset-src-badge"
                  :class="clipSourceKindMap.get(selectedNleClip.id) === 'audio-reconstruct' ? 'is-reconstruct' : 'is-ipa'"
                >
                  <IconSvg :name="clipSourceKindMap.get(selectedNleClip.id) === 'audio-reconstruct' ? 'reconstruct' : 'ipa'" :size="10" />
                  <span>{{ clipSourceKindMap.get(selectedNleClip.id) === 'audio-reconstruct' ? t('studio.stage.ui.badgeReconstruct') : t('studio.stage.ui.badgeIpaSynth') }}</span>
                </span>
              </div>
              <h3>{{ selectedNleClip?.label ?? t('studio.stage.ui.emptyTrack') }}</h3>
              <div v-if="selectedNleClip" class="clip-range"><span>{{ t('studio.stage.ui.inPoint') }}<b>{{ formatTimecode(selectedNleClip.startSmp) }}</b></span><span>{{ t('studio.stage.ui.outPoint') }}<b>{{ formatTimecode(selectedNleClip.endSmp) }}</b></span></div>
            </div>

            <!-- Inspector Sub-Tabs (.seg.control-seg) -->
            <div v-if="isStageAudioTrack(selectedStageTarget)" class="seg control-seg ss-insp-tabs" role="tablist" :aria-label="t('studio.stage.ui.audioTabsAria')">
              <button
                type="button"
                role="tab"
                :class="{ active: inspectorAudioTab === 'mix' }"
                :aria-selected="inspectorAudioTab === 'mix'"
                @click="inspectorAudioTab = 'mix'"
              >{{ t('studio.stage.ui.tabMix') }}</button>
              <button
                v-if="isStageVocalTrack(selectedStageTarget)"
                type="button"
                role="tab"
                :class="{ active: inspectorAudioTab === 'phoneme' }"
                :aria-selected="inspectorAudioTab === 'phoneme'"
                @click="inspectorAudioTab = 'phoneme'"
              >{{ t('studio.stage.ui.tabPhones') }}</button>
              <button
                type="button"
                role="tab"
                :class="{ active: inspectorAudioTab === 'transfer' }"
                :aria-selected="inspectorAudioTab === 'transfer'"
                @click="inspectorAudioTab = 'transfer'"
              >{{ t('studio.stage.ui.tabTransfer') }}</button>
            </div>
            <div v-else class="seg control-seg ss-insp-tabs" role="tablist" :aria-label="t('studio.stage.ui.visualTabsAria')">
              <button
                type="button"
                role="tab"
                :class="{ active: inspectorVisualTab === 'main' }"
                :aria-selected="inspectorVisualTab === 'main'"
                @click="inspectorVisualTab = 'main'"
              >{{ selectedStageTarget === 'v0' ? t('studio.stage.ui.tabBgCam') : selectedStageTarget === 'v3' ? t('studio.stage.ui.tabSubColor') : t('studio.stage.ui.tabTransformKf') }}</button>
              <button
                type="button"
                role="tab"
                :class="{ active: inspectorVisualTab === 'fx' }"
                :aria-selected="inspectorVisualTab === 'fx'"
                @click="inspectorVisualTab = 'fx'"
              >{{ selectedStageTarget === 'v0' ? t('studio.stage.ui.tabLookOutro') : selectedStageTarget === 'v3' ? t('studio.stage.ui.tabTransformTrans') : t('studio.stage.ui.tabLookTrans') }}</button>
            </div>

            <!-- Quick Cross-Module Links -->
            <div v-if="selectedNleClip && !isStageAudioTrack(selectedNleClip.track) && (stagePhrase(selectedNleClip) || (selectedNleClip.track === 'v1' && selectedStageVoice))" class="stage-voice-actions">
              <button v-if="selectedNleClip.track === 'v1' && selectedStageVoice" type="button" class="btn sm primary"
                :disabled="sendingStageVoice" @click="sendStageVoiceToAnnotation">
                {{ sendingStageVoice ? t('studio.stage.ui.preparingVoice') : t('studio.stage.ui.sendToSynth') }}
              </button>
              <button v-if="stagePhrase(selectedNleClip)" type="button" class="btn sm"
                @click="openAlignedArranger(stagePhrase(selectedNleClip)!.id)">{{ t('studio.stage.ui.openArranger') }}</button>
            </div>

            <!-- Strict Timeline Gating Notice When Playhead Is Outside Active Clip Interval -->
            <div v-if="!playheadInInspectorSelection" class="editorial-card ss-oor-card">
              <div class="ss-oor-head">
                <IconSvg name="warn" :size="13" />
                <span>{{ selectedNleClip ? t('studio.stage.ui.playheadOutsideClip') : t('studio.stage.ui.noClipAtPlayhead') }}</span>
              </div>
              <button
                v-if="nearestClipForSelectedTrack"
                type="button"
                class="btn xs primary"
                @click="jumpPlayheadToNearestClip(selectedStageTarget)"
              >
                <IconSvg name="chevron-right" :size="11" />
                <span>{{ selectedNleClip ? t('studio.stage.ui.jumpSelectedClipIn', { tc: formatTimecode(nearestClipForSelectedTrack.startSmp) }) : t('studio.stage.ui.jumpNearestClipIn', { tc: formatTimecode(nearestClipForSelectedTrack.startSmp) }) }}</span>
              </button>
              <span v-else class="muted ss-oor-empty">
                {{ t('studio.stage.ui.trackHasNoClips', { track: selectedTrackName }) }}
              </span>
            </div>

            <!-- ===== AUDIO TRACKS: MIX & ENVELOPE TAB ===== -->
            <div v-if="selectedAudioTrackSettings && inspectorAudioTab === 'mix'" class="param-sec stage-audio-inspector">
              <div class="param-sec-title">
                <span>{{ isStageVocalTrack(selectedStageTarget) ? t('studio.stage.ui.vocalTrackMix') : t('studio.stage.ui.musicTrackMix') }}</span>
                <button
                  v-if="canRemoveStageAudioTrack(store.project.value, selectedAudioTrackSettings.id, audioTrackSettings)"
                  type="button"
                  class="btn xs danger-outline"
                  :title="t('studio.stage.ui.deleteVocalTrackTitle')"
                  @click="removeStageVoiceTrack(selectedAudioTrackSettings.id)"
                >
                  <IconSvg name="trash" :size="11" />
                  <span>{{ t('studio.stage.ui.deleteTrack') }}</span>
                </button>
              </div>
              <label class="stage-track-setting">{{ t('studio.stage.ui.trackName') }}
                <input class="inp" maxlength="60" :aria-label="t('studio.stage.ui.trackName')" :value="selectedAudioTrackSettings.name"
                  @change="e => setTrackName(selectedAudioTrackSettings!, e)" />
              </label>
              <div v-if="isStageVocalTrack(selectedStageTarget)" class="stage-track-setting">
                <span>{{ t('studio.stage.ui.tractModel') }}</span>
                <CustomSelect
                  :model-value="selectedTrackSpeaker"
                  :options="speakerSelectOptions"
                  size="sm"
                  :aria-label="t('studio.stage.ui.tractModelAria')"
                  @update:model-value="v => configureStageTrack(selectedAudioTrackSettings!.id, {}, String(v) as VcProject['voices'][string]['speaker'])"
                />
              </div>
              <div class="stage-mix-fields">
                <label>{{ t('studio.stage.ui.trackGain') }} <input class="inp mono" type="number" min="0" max="200" step="1" :aria-label="t('studio.stage.ui.trackGain')"
                  :value="Math.round(selectedAudioTrackSettings.gain*100)" @change="e => setTrackGain(selectedAudioTrackSettings!, e)" />%</label>
                <label><input type="checkbox" :checked="selectedAudioTrackSettings.muted"
                  @change="e => configureStageTrack(selectedAudioTrackSettings!.id, { muted:(e.target as HTMLInputElement).checked })" /> {{ t('studio.stage.ui.trackMute') }}</label>
                <label><input type="checkbox" :checked="Boolean(selectedAudioTrackSettings.solo)"
                  @change="e => configureStageTrack(selectedAudioTrackSettings!.id, { solo:(e.target as HTMLInputElement).checked })" /> {{ t('studio.stage.ui.trackSolo') }}</label>
              </div>
              <template v-if="selectedNleClip && isStageAudioTrack(selectedNleClip.track)">
                <div class="param-sec-title"><span>{{ t('studio.stage.ui.clipMix') }}</span></div>
                <div class="stage-track-setting">
                  <span>{{ t('studio.stage.ui.selectedClipTrack') }}</span>
                  <CustomSelect
                    :model-value="selectedNleClip.track"
                    :options="audioTrackOptions"
                    size="sm"
                    :aria-label="t('studio.stage.ui.selectedClipTrack')"
                    @update:model-value="v => moveAudioClipToTrack(selectedNleClip!, v)"
                  />
                </div>
                <div class="stage-mix-fields">
                  <label>{{ t('studio.stage.ui.clipGain') }} <input class="inp mono" type="number" min="0" max="200" step="1" :aria-label="t('studio.stage.ui.clipGain')"
                    :value="Math.round((selectedNleClip.gain ?? 1)*100)"
                    @change="e => { const input=e.target as HTMLInputElement; const value=input.valueAsNumber; if (Number.isFinite(value) && value>=0 && value<=200) editDuetMix(selectedNleClip!, { gain:value/100 }); else input.value=String(Math.round((selectedNleClip!.gain ?? 1)*100)); }" />%</label>
                  <label><input type="checkbox" :checked="selectedNleClip.muted"
                    @change="e => editDuetMix(selectedNleClip!, { muted:(e.target as HTMLInputElement).checked })" /> {{ t('studio.stage.ui.clipMute') }}</label>
                </div>
                <StageClipGain :clip="selectedNleClip" :playhead-smp="store.playheadSmp.value" @seek="seek"
                  @change="points => editDuetMix(selectedNleClip!, { gainPoints: points.length ? points : undefined }, t('studio.stage.ui.cmdEditGainKf'))" />
                <div v-if="isStageVocalTrack(selectedNleClip.track)" class="stage-voice-actions">
                  <button type="button" class="btn sm primary" :disabled="sendingStageVoice"
                    @click="sendStageVoiceToAnnotation">{{ sendingStageVoice ? t('studio.stage.ui.preparingVoice') : t('studio.stage.ui.sendToSynth') }}</button>
                  <button type="button" class="btn sm" :disabled="!canOpenClipInArranger(selectedNleClip)"
                    @click="sendStageClipOrAssetToArranger(selectedNleClip)">{{ t('studio.stage.ui.sendToArranger') }}</button>
                  <button type="button" class="btn sm" :disabled="!voiceTransferChoices.some(item => item.id === selectedNleClip?.id)"
                    @click="openVoiceTransferForClip(selectedNleClip.id)">{{ t('studio.stage.ui.tabTransfer') }}</button>
                  <button v-if="stagePhrase(selectedNleClip)" type="button" class="btn sm"
                    :disabled="renderingStageVoice" @click="renderStageVoice">{{ renderingStageVoice ? t('studio.stage.ui.synthesizing') : t('studio.stage.ui.resynthClip') }}</button>
                </div>
              </template>
            </div>

            <!-- ===== VOCAL TRACKS: PHONEME & PHONATION TAB ===== -->
            <template v-if="isStageVocalTrack(selectedStageTarget) && inspectorAudioTab === 'phoneme'">
              <div v-if="selectedClipUsesBakedAudio" class="editorial-card ss-baked-card">
                <div class="ss-baked-head">
                  <IconSvg name="warn" :size="13" />
                  <span>{{ t('studio.stage.ui.bakedAudioNotice') }}</span>
                </div>
                <p class="muted ss-baked-desc">{{ t('studio.stage.ui.bakedAudioDesc') }}</p>
                <button
                  v-if="selectedNleClip && stagePhrase(selectedNleClip)"
                  type="button"
                  class="btn xs primary"
                  :disabled="renderingStageVoice"
                  @click="renderStageVoice"
                >
                  {{ renderingStageVoice ? t('studio.stage.ui.synthesizing') : t('studio.stage.ui.resynthClip') }}
                </button>
              </div>

              <!-- 1. Syllable & Clickable Phoneme Chips -->
              <div class="param-sec">
                <div class="param-sec-title">
                  <span>{{ t('studio.stage.ui.syllableSeq', { track: selectedStageTarget.toUpperCase() }) }}</span>
                  <span v-if="activeA1Segment" class="mono tree-tag ss-a1-live-tag">
                    {{ t('studio.stage.ui.playingPhone', { ipa: activeA1Segment.seg.ipa }) }}
                  </span>
                  <span v-else class="mono muted">{{ t('studio.stage.ui.syllableCount', { count: a1Syllables.length }) }}</span>
                </div>
                <div class="ss-a1-syl-list">
                  <div
                    v-for="syl in a1Syllables"
                    :key="syl.id"
                    class="ss-a1-syl-card"
                    :class="{ selected: store.selectedSyllableId.value === syl.id }"
                  >
                    <div class="ss-a1-syl-hdr">
                      <span class="ss-a1-syl-txt">{{ syl.text }}</span>
                      <span v-if="syl.tone_levels" class="mono muted ss-a1-syl-tone">{{ syl.tone_levels }}</span>
                    </div>
                    <div class="ss-a1-seg-row">
                      <button
                        v-for="seg in syl.segments"
                        :key="seg.id"
                        type="button"
                        class="ss-a1-chip ipa"
                        translate="no"
                        :class="{
                          selected: store.selectedPhonemeIds.value.includes(seg.id),
                          playing: activeA1Segment?.seg.id === seg.id,
                        }"
                        :title="t('studio.stage.ui.selectPhoneTitle', { ipa: seg.ipa, ms: Math.round(samplesToMs(seg.end_smp - seg.start_smp)) })"
                        @click="selectA1Phoneme(syl, seg)"
                      >
                        <span>{{ seg.ipa }}</span>
                      </button>
                    </div>
                  </div>
                </div>
              </div>

              <!-- 2. Inline Selected Phoneme Duration (retime) + Local Audition -->
              <div v-if="selectedA1Entry" class="param-sec">
                <div class="param-sec-title">
                  <span>{{ t('studio.stage.ui.phoneEditTitle', { text: selectedA1Entry.syl.text, ipa: selectedA1Entry.seg.ipa }) }}</span>
                  <span class="mono tree-tag">{{ phonemeRoleLabel(selectedA1Entry.seg.role) }}</span>
                </div>
                <div class="ss-a1-seg-meta mono">
                  <span>{{ selectedA1Entry.seg.voiced ? t('studio.stage.ui.voiced') : t('studio.stage.ui.voiceless') }}</span>
                  <span>{{ formatTimecode(selectedA1Entry.seg.start_smp) }}–{{ formatTimecode(selectedA1Entry.seg.end_smp) }}</span>
                  <span v-if="selectedA1Entry.seg.stop_timing" class="ss-stop-badge">{{ t('studio.stage.ui.stopRigidMin') }}</span>
                </div>
                <button
                  type="button"
                  class="btn sm primary ss-a1-audition"
                  :disabled="isAuditioningA1 || store.isSynthesizing.value"
                  @click="auditionSelectedPhonemeLocal"
                >
                  <IconSvg name="volume" :size="12" />
                  <span>{{ isAuditioningA1 ? t('studio.stage.ui.auditioning') : t('studio.stage.ui.localAudition', { speaker: selectedTrackSpeaker }) }}</span>
                </button>
                <CompactSlider
                  :model-value="selectedA1DurMs"
                  :label="t('studio.stage.ui.phoneDurLabel')"
                  :min="5"
                  :max="600"
                  :step="1"
                  :decimals="0"
                  :default-value="100"
                  unit="ms"
                  @update:model-value="onA1DurationInput"
                  @change="commitA1SegmentDuration"
                />
              </div>

              <!-- 3. Voice source and recorded VoQS anchors (scoped per vocal phrase/track) -->
              <div class="param-sec">
                <div class="param-sec-title">
                  <span>{{ t('studio.stage.ui.sourceAndPhonation') }}{{ isScopedNonMainPhrase ? t('studio.stage.ui.independentClipSuffix') : '' }}</span>
                  <span class="mono muted">{{ t('studio.stage.ui.anchorCount', { count: scopedPhonationAnchors.length }) }}</span>
                </div>
                <CompactSlider
                  :model-value="a1F0DisplayHz"
                  :label="t('studio.stage.ui.sourceF0Label')"
                  :min="Math.min(F0_UI_SLIDER_HZ.min, Number.isFinite(a1F0DisplayHz) && a1F0DisplayHz > 0 ? Math.floor(a1F0DisplayHz) : F0_UI_SLIDER_HZ.min)"
                  :max="Math.max(F0_UI_SLIDER_HZ.max, Number.isFinite(a1F0DisplayHz) ? Math.ceil(a1F0DisplayHz) : F0_UI_SLIDER_HZ.max)"
                  :step="1"
                  :decimals="0"
                  unit="Hz"
                  :default-value="125"
                  @update:model-value="(v) => { f0DraftHz = v; }"
                  @change="(v) => commitGlottisField('f0_hz', v)"
                />
                <CompactSlider
                  :model-value="a1PrDisplayPa"
                  :label="t('studio.stage.ui.subglottalPrLabel')"
                  :min="PRESSURE_LIMIT_PA.min"
                  :max="PRESSURE_LIMIT_PA.max"
                  :step="10"
                  :decimals="0"
                  unit="Pa"
                  :default-value="800"
                  @update:model-value="(v) => { prDraftPa = v; }"
                  @change="(v) => commitGlottisField('pr_pa', v)"
                />
                <div class="ss-a1-subhead">
                  <span>{{ t('studio.stage.ui.voqsAnchors') }}</span>
                  <span class="mono muted">{{ formatTimecode(a1PhonationTargetSmp) }}</span>
                </div>
                <VoqsAnchorPicker :anchor="nearbyA1Anchor" @apply="applyA1Voqs" />
              </div>
            </template>

            <!-- ===== V0 BACKGROUND & CINEMA ===== -->
            <template v-if="selectedStageTarget === 'v0'">
              <template v-if="inspectorVisualTab === 'main'">
                <div class="param-sec">
                  <div class="param-sec-title">
                    <span>{{ t('studio.stage.ui.bgMedia') }}</span>
                    <label class="ss-vis-chk"><input v-model="v0Video.visible" type="checkbox" @change="commitBackground" /> {{ t('studio.stage.ui.visible') }}</label>
                  </div>
                  <p class="ss-v0-status">{{ activeVideo?.name ?? t('studio.stage.ui.bgMatteStatus') }}</p>
                  <button type="button" class="btn sm" @click="videoInputRef?.click()"><IconSvg name="upload" :size="12" />{{ t('studio.stage.ui.insertVideoAtPlayhead') }}</button>
                  <div v-if="activeVideo" class="ss-check-row">
                    <label><input v-model="v0Video.muted" type="checkbox" /> {{ t('studio.stage.ui.previewMute') }}</label>
                  </div>
                  <CompactSlider v-model="v0Video.opacity" :label="t('studio.stage.ui.opacity')" :min="0" :max="1" :step="0.02" :default-value="1" @change="commitBackground" />
                  <CompactSlider v-model="v0Video.scale" :label="t('studio.stage.ui.frameScale')" :min="0.5" :max="2" :step="0.02" :default-value="1" @change="commitBackground" />
                </div>

                <div class="param-sec ss-fx-body">
                  <div class="param-sec-title">
                    <span>{{ t('studio.stage.ui.stageLookAndCam') }}</span>
                    <span class="mono muted">{{ cinemaFx.camera === 'none' ? cinemaFx.look : cinemaFx.camera }}</span>
                  </div>
                  <div class="stage-track-setting">
                    <span>{{ t('studio.stage.ui.stageLook') }}</span>
                    <CustomSelect
                      :model-value="cinemaFx.look"
                      :options="stageLookOptions"
                      size="sm"
                      :aria-label="t('studio.stage.ui.stageLook')"
                      @update:model-value="v => commitCinemaFx({ look: v as StageCinemaConfig['look'] }, t('studio.stage.ui.cmdSwitchLook'))"
                    />
                  </div>
                  <template v-if="cinemaFx.look === 'figura'">
                    <label class="stage-track-setting">{{ t('studio.stage.ui.rightTitleLabel') }}
                      <input
                        ref="inspectorTitleInputRef"
                        class="inp"
                        :class="{ 'is-locate-flash': titleLocateFlash === 'inspector' }"
                        maxlength="24"
                        :aria-label="t('studio.stage.ui.rightTitleLabel')"
                        :placeholder="t('studio.stage.ui.rightTitlePlaceholder')"
                        :value="cinemaFx.lookTitle"
                        @input="onStageTitleInput"
                        @change="onStageTitleCommit"
                        @keydown.enter="($event.target as HTMLInputElement).blur()"
                      />
                    </label>
                    <CompactSlider
                      :model-value="Math.round(cinemaFx.lookTitleScale * 100)"
                      :label="t('studio.stage.ui.rightTitleSizeLabel')"
                      :min="50"
                      :max="160"
                      :step="5"
                      :decimals="0"
                      :default-value="100"
                      unit="%"
                      @update:model-value="v => { cinemaFx.lookTitleScale = Math.max(0.5, Math.min(1.6, v / 100)); }"
                      @change="v => commitCinemaFx({ lookTitleScale: Math.max(0.5, Math.min(1.6, Math.round(v) / 100)) }, t('studio.stage.ui.cmdEditTitleSize'))"
                    />
                    <label class="stage-track-setting">{{ t('studio.stage.ui.rightSealLabel') }}
                      <input
                        class="inp"
                        maxlength="16"
                        :placeholder="t('studio.stage.ui.rightSealPlaceholder')"
                        :value="cinemaFx.lookSeal"
                        @change="e => commitCinemaFx({ lookSeal: (e.target as HTMLInputElement).value }, t('studio.stage.ui.cmdEditSeal'))"
                      />
                    </label>
                    <div class="ss-check-row">
                      <label>
                        <input
                          type="checkbox"
                          :checked="cinemaFx.speechStage"
                          @change="e => commitCinemaFx({ speechStage: (e.target as HTMLInputElement).checked }, t('studio.stage.ui.cmdToggleSpeechStage'))"
                        />
                        {{ t('studio.stage.ui.speechStageCheck') }}
                      </label>
                    </div>
                    <div v-if="cinemaFx.speechStage" class="ss-check-row">
                      <label>
                        <input
                          type="checkbox"
                          :checked="cinemaFx.velumBadge"
                          @change="e => commitCinemaFx({ velumBadge: (e.target as HTMLInputElement).checked }, t('studio.stage.ui.cmdToggleVelumBadge'))"
                        />
                        {{ t('studio.stage.ui.velumBadgeCheck') }}
                      </label>
                    </div>
                    <label v-if="cinemaFx.speechStage" class="stage-track-setting">{{ t('studio.stage.ui.speechFootnoteLabel') }}
                      <input
                        class="inp"
                        maxlength="120"
                        :placeholder="t('studio.stage.ui.speechFootnotePlaceholder')"
                        :value="cinemaFx.speechFootnote"
                        @change="e => commitCinemaFx({ speechFootnote: (e.target as HTMLInputElement).value }, t('studio.stage.ui.cmdEditFootnote'))"
                      />
                    </label>
                    <div class="ss-check-row">
                      <label>
                        <input
                          type="checkbox"
                          :checked="cinemaFx.pianoRoll"
                          @change="e => commitCinemaFx({ pianoRoll: (e.target as HTMLInputElement).checked }, t('studio.stage.ui.cmdTogglePianoRoll'))"
                        />
                        {{ t('studio.stage.ui.pianoRollCheck') }}
                      </label>
                    </div>
                    <div v-if="cinemaFx.pianoRoll" class="stage-track-setting">
                      <span>{{ t('studio.stage.ui.rollKeyLabel') }}</span>
                      <CustomSelect
                        :model-value="cinemaFx.rollKeyLabel"
                        :options="rollKeyLabelOptions"
                        size="sm"
                        :aria-label="t('studio.stage.ui.rollKeyLabel')"
                        @update:model-value="v => commitCinemaFx({ rollKeyLabel: v as StageCinemaConfig['rollKeyLabel'] }, t('studio.stage.ui.cmdSwitchRollKey'))"
                      />
                    </div>
                  </template>
                  <div class="ss-check-row">
                    <label>
                      <input
                        type="checkbox"
                        :checked="cinemaFx.gridFloor"
                        @change="e => commitCinemaFx({ gridFloor: (e.target as HTMLInputElement).checked }, t('studio.stage.ui.cmdToggleGridFloor'))"
                      />
                      {{ t('studio.stage.ui.gridFloorCheck') }}
                    </label>
                  </div>
                  <div class="stage-track-setting">
                    <span>{{ t('studio.stage.ui.globalCameraPreset') }}</span>
                    <CustomSelect
                      :model-value="cinemaFx.camera"
                      :options="cameraPresetOptions"
                      size="sm"
                      :aria-label="t('studio.stage.ui.globalCameraPreset')"
                      @update:model-value="v => commitCinemaFx({ camera: v as StageCinemaConfig['camera'] }, t('studio.stage.ui.cmdSwitchCamera'))"
                    />
                  </div>
                  <CompactSlider
                    v-if="cinemaFx.camera !== 'none'"
                    :model-value="cinemaFx.cameraStrength"
                    :label="t('studio.stage.ui.camStrength')"
                    :min="0.2"
                    :max="2"
                    :step="0.05"
                    :decimals="2"
                    :default-value="1"
                    @change="v => commitCinemaFx({ cameraStrength: v }, t('studio.stage.ui.cmdAdjustCamStrength'))"
                  />
                  <CompactSlider
                    :model-value="cinemaFx.handheldAmp"
                    :label="t('studio.stage.ui.handheldAmp')"
                    :min="0"
                    :max="1"
                    :step="0.05"
                    :decimals="2"
                    :default-value="0"
                    @change="v => commitCinemaFx({ handheldAmp: v }, t('studio.stage.ui.cmdAdjustHandheld'))"
                  />
                </div>
              </template>

              <div v-else class="param-sec ss-fx-body">
                <div class="param-sec-title">
                  <span>{{ t('studio.stage.ui.filmRhythmOutro') }}</span>
                  <span class="mono muted">{{ cinemaFx.outro !== 'none' ? cinemaFx.outro : cinemaFx.rhythmFx !== 'none' ? cinemaFx.rhythmFx : t('studio.stage.ui.postProcess') }}</span>
                </div>
                <CompactSlider
                  :model-value="cinemaFx.vignette"
                  :label="t('studio.stage.ui.vignette')"
                  :min="0"
                  :max="1"
                  :step="0.05"
                  :decimals="2"
                  :default-value="0"
                  @change="v => commitCinemaFx({ vignette: v }, t('studio.stage.ui.cmdAdjustVignette'))"
                />
                <CompactSlider
                  :model-value="cinemaFx.grain"
                  :label="t('studio.stage.ui.grain')"
                  :min="0"
                  :max="1"
                  :step="0.05"
                  :decimals="2"
                  :default-value="0"
                  @change="v => commitCinemaFx({ grain: v }, t('studio.stage.ui.cmdAdjustGrain'))"
                />
                <CompactSlider
                  :model-value="cinemaFx.halation"
                  :label="t('studio.stage.ui.halation')"
                  :min="0"
                  :max="1"
                  :step="0.05"
                  :decimals="2"
                  :default-value="0"
                  @change="v => commitCinemaFx({ halation: v }, t('studio.stage.ui.cmdAdjustHalation'))"
                />
                <div class="stage-track-setting">
                  <span>{{ t('studio.stage.ui.rhythmFx') }}</span>
                  <CustomSelect
                    :model-value="cinemaFx.rhythmFx"
                    :options="rhythmFxOptions"
                    size="sm"
                    :aria-label="t('studio.stage.ui.rhythmFx')"
                    @update:model-value="v => commitCinemaFx({ rhythmFx: v as StageCinemaConfig['rhythmFx'] }, t('studio.stage.ui.cmdSwitchRhythmFx'))"
                  />
                </div>
                <CompactSlider
                  v-if="cinemaFx.rhythmFx !== 'none'"
                  :model-value="cinemaFx.rhythmIntensity"
                  :label="t('studio.stage.ui.rhythmIntensity')"
                  :min="0.1"
                  :max="1"
                  :step="0.05"
                  :decimals="2"
                  :default-value="0.65"
                  @change="v => commitCinemaFx({ rhythmIntensity: v }, t('studio.stage.ui.cmdAdjustRhythmIntensity'))"
                />
                <div class="stage-track-setting">
                  <span>{{ t('studio.stage.ui.outroPreset') }}</span>
                  <CustomSelect
                    :model-value="cinemaFx.outro"
                    :options="outroPresetOptions"
                    size="sm"
                    :aria-label="t('studio.stage.ui.outroPreset')"
                    @update:model-value="v => commitCinemaFx({ outro: v as StageCinemaConfig['outro'] }, t('studio.stage.ui.cmdSwitchOutro'))"
                  />
                </div>
                <template v-if="cinemaFx.outro !== 'none'">
                  <CompactSlider
                    :model-value="cinemaFx.outroSec"
                    :label="t('studio.stage.ui.outroSec')"
                    :min="0.6"
                    :max="4"
                    :step="0.1"
                    :decimals="1"
                    :default-value="1.5"
                    unit="s"
                    @change="v => commitCinemaFx({ outroSec: v }, t('studio.stage.ui.cmdAdjustOutroSec'))"
                  />
                  <template v-if="cinemaFx.outro === 'title-lockup'">
                    <label class="stage-track-setting">{{ t('studio.stage.ui.outroTitle') }}
                      <input
                        class="inp"
                        maxlength="60"
                        :value="cinemaFx.outroTitle"
                        @change="e => commitCinemaFx({ outroTitle: (e.target as HTMLInputElement).value }, t('studio.stage.ui.cmdEditOutroTitle'))"
                      />
                    </label>
                    <label class="stage-track-setting">{{ t('studio.stage.ui.outroSubtitle') }}
                      <input
                        class="inp"
                        maxlength="80"
                        :value="cinemaFx.outroSubtitle"
                        @change="e => commitCinemaFx({ outroSubtitle: (e.target as HTMLInputElement).value }, t('studio.stage.ui.cmdEditOutroSubtitle'))"
                      />
                    </label>
                  </template>
                </template>
              </div>
            </template>

            <!-- ===== V3 SUBTITLE CONTENT & COLORS (MAIN TAB) ===== -->
            <template v-else-if="selectedStageTarget === 'v3' && inspectorVisualTab === 'main'">
              <div v-if="subtitleDraft && selectedNleClip?.track === 'v3'" class="param-sec duet-controls">
                <div class="param-sec-title"><span>{{ t('studio.stage.ui.subEditSec') }}</span></div>
                <div class="stage-track-setting">
                  <span>{{ t('studio.stage.ui.subInterval') }}</span>
                  <CustomSelect
                    :model-value="subtitleDraft.id"
                    :options="subtitleIntervalOptions"
                    size="sm"
                    :aria-label="t('studio.stage.ui.subIntervalAria')"
                    @update:model-value="selectSubtitleInterval"
                  />
                </div>
                <label>{{ t('studio.stage.ui.subLyric') }} <input ref="subtitleLyricInputRef" class="inp" :value="subtitleDraft.text" @change="e => editDuetSubtitle('text', e)" /></label>
                <label>IPA <input class="inp ipa" translate="no" :value="subtitleDraft.ipa.join('')" @change="e => editDuetSubtitle('ipa', e)" /></label>
              </div>

              <div class="param-sec">
                <div class="param-sec-title">
                  <span>{{ t('studio.stage.ui.subStyleTitle') }}</span>
                  <label class="ss-vis-chk"><input v-model="v3Sub.visible" type="checkbox" @change="commitLayerVisibility('v3')" /> {{ t('studio.stage.ui.visible') }}</label>
                </div>
                <div class="ss-check-row">
                  <label><input v-model="v3Sub.showIpa" type="checkbox" @change="commitSubtitleStyle({ show_ipa: v3Sub.showIpa })" /> {{ t('studio.stage.ui.showIpaLine') }}</label>
                  <label>
                    <input
                      type="checkbox"
                      :checked="subtitleCaptionFx.karaokeFill"
                      @change="e => commitSubtitleCaptionFx({ karaokeFill: (e.target as HTMLInputElement).checked }, t('studio.stage.ui.cmdToggleKaraoke'))"
                    /> {{ t('studio.stage.ui.karaokeCheck') }}
                  </label>
                </div>
                <CustomSelect
                  class="ss-sub-reveal-sel"
                  :model-value="v3Sub.reveal"
                  :options="subtitleRevealOptions"
                  size="sm"
                  @update:model-value="value => commitSubtitleStyle({ reveal_mode: value as SubtitleStyleConfig['reveal_mode'] })"
                />
                <CompactSlider v-model="v3Sub.fontSizePx" :label="t('studio.stage.ui.subFontSize')" :min="14" :max="SUBTITLE_MAX_FONT_PX" :step="1" :decimals="0" :default-value="240" unit="px" @change="value => commitSubtitleStyle({ font_size_px: value })" />
                <CompactSlider v-model="v3Sub.tiltDeg" :label="t('studio.stage.ui.subTilt')" :min="-12" :max="12" :step="0.5" :decimals="1" :default-value="0" unit="°" @change="value => commitSubtitleStyle({ tilt_deg: value })" />

                <!-- Subtitle Color Presets & Adaptive Contrast -->
                <div class="ss-a1-subhead">
                  <span>{{ t('studio.stage.ui.colorPresets') }}</span>
                  <label class="ss-vis-chk">
                    <input
                      type="checkbox"
                      :checked="!subtitleCaptionFx.customColors"
                      @change="e => commitSubtitleCaptionFx({ customColors: !(e.target as HTMLInputElement).checked }, t('studio.stage.ui.cmdToggleAutoColors'))"
                    /> {{ t('studio.stage.ui.autoColorsCheck') }}
                  </label>
                </div>
                <div class="ss-color-presets">
                  <button
                    v-for="preset in subtitleColorPresets"
                    :key="preset.id"
                    type="button"
                    class="btn xs"
                    :class="{ active: preset.customColors ? (subtitleCaptionFx.customColors && v3Sub.textColor.toLowerCase() === preset.textColor.toLowerCase() && v3Sub.highlightColor.toLowerCase() === preset.highlightColor.toLowerCase()) : !subtitleCaptionFx.customColors }"
                    @click="applySubtitleColorPreset(preset)"
                  >
                    {{ preset.label }}
                  </button>
                </div>
                <div class="ss-color-row">
                  <label class="ss-color-chip">
                    <span>{{ t('studio.stage.ui.textColor') }}</span>
                    <input
                      type="color"
                      :aria-label="t('studio.stage.ui.textColorAria')"
                      :value="v3Sub.textColor"
                      @input="e => onSubtitleColorPick('text_color', (e.target as HTMLInputElement).value)"
                    />
                  </label>
                  <label class="ss-color-chip">
                    <span>{{ t('studio.stage.ui.highlightColor') }}</span>
                    <input
                      type="color"
                      :aria-label="t('studio.stage.ui.highlightColorAria')"
                      :value="v3Sub.highlightColor"
                      @input="e => onSubtitleColorPick('highlight_color', (e.target as HTMLInputElement).value)"
                    />
                  </label>
                </div>
                <div class="ss-check-row">
                  <label>
                    <input
                      type="checkbox"
                      :checked="subtitleCaptionFx.strokeEnabled"
                      @change="e => commitSubtitleCaptionFx({ strokeEnabled: (e.target as HTMLInputElement).checked }, t('studio.stage.ui.cmdToggleStroke'))"
                    /> {{ t('studio.stage.ui.strokeCheck') }}
                  </label>
                  <input
                    v-if="subtitleCaptionFx.strokeEnabled"
                    type="color"
                    class="ss-stroke-picker"
                    :aria-label="t('studio.stage.ui.strokeColorAria')"
                    :value="subtitleCaptionFx.strokeColor"
                    @input="e => commitSubtitleCaptionFx({ strokeColor: (e.target as HTMLInputElement).value }, t('studio.stage.ui.cmdEditStrokeColor'))"
                  />
                  <label>
                    <input
                      type="checkbox"
                      :checked="subtitleCaptionFx.shadowEnabled"
                      @change="e => commitSubtitleCaptionFx({ shadowEnabled: (e.target as HTMLInputElement).checked }, t('studio.stage.ui.cmdToggleShadow'))"
                    /> {{ t('studio.stage.ui.shadowCheck') }}
                  </label>
                </div>

                <div class="stage-jitter" :aria-label="t('studio.stage.ui.sizeJitterAria')">
                  <label><input v-model="subtitleJitter.enabled" type="checkbox" @change="commitSubtitleJitter" /> {{ t('studio.stage.ui.sizeJitterCheck') }}</label>
                  <div class="stage-jitter-values" v-if="subtitleJitter.enabled">
                    <label>{{ t('studio.stage.ui.minPct') }}<input v-model.number="subtitleJitter.min_pct" class="inp mono" type="number" :min="SUBTITLE_MIN_JITTER_PCT"
                      :max="SUBTITLE_MAX_JITTER_PCT" step="1" @change="commitSubtitleJitter" /></label>
                    <label>{{ t('studio.stage.ui.maxPct') }}<input v-model.number="subtitleJitter.max_pct" class="inp mono" type="number" :min="SUBTITLE_MIN_JITTER_PCT"
                      :max="SUBTITLE_MAX_JITTER_PCT" step="1" @change="commitSubtitleJitter" /></label>
                    <label>{{ t('studio.stage.ui.randomSeed') }}<input v-model.number="subtitleJitter.seed" class="inp mono" type="number" step="1" @change="commitSubtitleJitter" /></label>
                  </div>
                </div>
                <div class="stage-jitter" :aria-label="t('studio.stage.ui.angleJitterAria')">
                  <label><input v-model="subtitleAngleJitter.enabled" type="checkbox" @change="commitSubtitleAngleJitter" /> {{ t('studio.stage.ui.angleJitterCheck') }}</label>
                  <div class="stage-jitter-values" v-if="subtitleAngleJitter.enabled">
                    <label>{{ t('studio.stage.ui.minDeg') }}<input v-model.number="subtitleAngleJitter.min_deg" class="inp mono" type="number" :min="SUBTITLE_MIN_ANGLE_JITTER_DEG"
                      :max="SUBTITLE_MAX_ANGLE_JITTER_DEG" step="1" @change="commitSubtitleAngleJitter" /></label>
                    <label>{{ t('studio.stage.ui.maxDeg') }}<input v-model.number="subtitleAngleJitter.max_deg" class="inp mono" type="number" :min="SUBTITLE_MIN_ANGLE_JITTER_DEG"
                      :max="SUBTITLE_MAX_ANGLE_JITTER_DEG" step="1" @change="commitSubtitleAngleJitter" /></label>
                    <label>{{ t('studio.stage.ui.randomSeed') }}<input v-model.number="subtitleAngleJitter.seed" class="inp mono" type="number" step="1" @change="commitSubtitleAngleJitter" /></label>
                  </div>
                </div>
                <div class="stage-jitter" :aria-label="t('studio.stage.ui.colorJitterAria')">
                  <label><input v-model="subtitleColorJitter.enabled" type="checkbox" @change="commitSubtitleColorJitter" /> {{ t('studio.stage.ui.colorJitterCheck') }}</label>
                  <div class="stage-color-jitter-body" v-if="subtitleColorJitter.enabled">
                    <div class="seg control-seg" role="group" :aria-label="t('studio.stage.ui.colorJitterModeAria')">
                      <button
                        type="button"
                        :class="{ active: subtitleColorJitter.mode === 'palette' }"
                        :aria-pressed="subtitleColorJitter.mode === 'palette'"
                        @click="setSubtitleColorJitterMode('palette')"
                      >{{ t('studio.stage.ui.paletteRandom') }}</button>
                      <button
                        type="button"
                        :class="{ active: subtitleColorJitter.mode === 'gradient' }"
                        :aria-pressed="subtitleColorJitter.mode === 'gradient'"
                        @click="setSubtitleColorJitterMode('gradient')"
                      >{{ t('studio.stage.ui.gradientContinuous') }}</button>
                    </div>
                    <div class="ss-jitter-palettes">
                      <button
                        v-for="pal in subtitleColorJitterPalettes"
                        :key="pal.id"
                        type="button"
                        class="btn xs ss-jitter-pal-opt"
                        :class="{ active: subtitleColorJitter.palette_id === pal.id }"
                        @click="selectSubtitleColorJitterPalette(pal.id)"
                      >
                        <span
                          class="ss-jitter-swatch"
                          :style="jitterPalettePreviewStyle(pal.id === 'custom' && subtitleColorJitter.palette_id === 'custom' ? subtitleColorJitter.colors : pal.colors, subtitleColorJitter.mode)"
                        />
                        <span>{{ pal.label }}</span>
                      </button>
                    </div>
                    <div v-if="subtitleColorJitter.palette_id === 'custom'" class="ss-color-row">
                      <label v-for="(hex, idx) in subtitleColorJitter.colors.slice(0, 4)" :key="idx" class="ss-color-chip">
                        <span>{{ t('studio.stage.ui.colorStop', { idx: idx + 1 }) }}</span>
                        <input
                          type="color"
                          :aria-label="t('studio.stage.ui.colorStopAria', { idx: idx + 1 })"
                          :value="hex"
                          @input="e => updateSubtitleColorJitterStop(idx, (e.target as HTMLInputElement).value)"
                        />
                      </label>
                    </div>
                    <div class="stage-jitter-seed-row">
                      <label>{{ t('studio.stage.ui.randomSeed') }}<input v-model.number="subtitleColorJitter.seed" class="inp mono" type="number" step="1" @change="commitSubtitleColorJitter" /></label>
                    </div>
                  </div>
                </div>
              </div>
            </template>

            <!-- ===== KEYFRAMED TRACKS (V1/V2 MAIN TAB OR V3 FX TAB): TRANSFORM + KEYFRAMES ===== -->
            <template v-if="activeKeyframeTrack && ((activeKeyframeTrack === 'v3' && inspectorVisualTab === 'fx') || (activeKeyframeTrack !== 'v3' && inspectorVisualTab === 'main'))">
              <div v-if="selectedVisualLane > 0" class="editorial-card ss-sublane-card">
                <span>{{ t('studio.stage.ui.editingSubLane', { track: activeKeyframeTrack.toUpperCase(), lane: selectedVisualLane + 1 }) }}</span>
                <button
                  v-if="activeVisualLaneHasOverride"
                  type="button"
                  class="btn xs"
                  @click="clearSubLaneTransformOverride(activeKeyframeTrack, selectedVisualLane)"
                >{{ t('studio.stage.ui.restoreInheritMain') }}</button>
                <span v-else class="muted">{{ t('studio.stage.ui.subLaneOverrideHint') }}</span>
              </div>

              <div v-if="duetProject && selectedStageTarget === 'v2' && duetV2ClipOptions.length" class="duet-controls">
                <div class="stage-track-setting">
                  <span>{{ t('studio.stage.ui.stageLayer') }}</span>
                  <CustomSelect
                    :model-value="selectedNleClip?.id || ''"
                    :options="duetV2ClipOptions"
                    size="sm"
                    :aria-label="t('studio.stage.ui.selectSpriteLayerAria')"
                    @update:model-value="selectDuetV2Clip"
                  />
                </div>
              </div>

              <div v-if="activeKfStatus" class="param-sec ss-kf-sec">
                <div class="param-sec-title">
                  <span>{{ t('studio.stage.ui.transformKfTitle', { track: activeKeyframeTrack.toUpperCase(), laneSuffix: selectedVisualLane > 0 ? t('studio.stage.ui.laneSuffix', { lane: selectedVisualLane + 1 }) : '' }) }}</span>
                  <div class="ss-kf-head-right">
                    <button
                      type="button"
                      class="btn xs"
                      :class="{ active: autoKeyframe }"
                      :aria-pressed="autoKeyframe"
                      :title="t('studio.stage.ui.autoKfTitle')"
                      @click="autoKeyframe = !autoKeyframe"
                    >
                      {{ t('studio.stage.ui.autoKf') }}
                    </button>
                    <span class="mono tree-tag">{{ t('studio.stage.ui.kfCount', { count: activeKfStatus.count }) }}</span>
                  </div>
                </div>
                <div class="ss-kf-status">
                  <span class="kf-inline-diamond" :class="{ filled: Boolean(activeKfStatus.near) }" aria-hidden="true" />
                  <span class="ss-kf-status-txt mono">{{ activeKfStatus.statusText }}</span>
                </div>
                <div class="ss-kf-btns">
                  <button
                    type="button"
                    class="btn xs"
                    :title="t('studio.stage.ui.prevKfTitle')"
                    :disabled="!activeKfStatus.prev"
                    @click="jumpToPrevKeyframe(activeKeyframeTrack)"
                  >
                    <IconSvg name="chevron-left" :size="11" />
                    <span>{{ t('studio.stage.ui.prevKf') }}</span>
                  </button>
                  <button
                    type="button"
                    class="btn xs primary"
                    :title="activeKfStatus.near ? t('studio.stage.ui.updateKfTitle') : t('studio.stage.ui.addKfTitle')"
                    @click="upsertKeyframeAtPlayhead(activeKeyframeTrack, undefined, true)"
                  >
                    <span class="kf-btn-diamond" :class="{ filled: Boolean(activeKfStatus.near) }" aria-hidden="true" />
                    <span>{{ activeKfStatus.near ? t('studio.stage.ui.updateKfBtn') : t('studio.stage.ui.addKfBtn') }}</span>
                  </button>
                  <button
                    type="button"
                    class="btn xs"
                    :title="t('studio.stage.ui.deleteKfTitle')"
                    :disabled="!activeKfStatus.near"
                    @click="deleteKeyframeAtPlayhead(activeKeyframeTrack)"
                  >
                    <IconSvg name="trash" :size="11" />
                    <span>{{ t('studio.stage.ui.deleteKfBtn') }}</span>
                  </button>
                  <button
                    type="button"
                    class="btn xs"
                    :title="t('studio.stage.ui.nextKfTitle')"
                    :disabled="!activeKfStatus.next"
                    @click="jumpToNextKeyframe(activeKeyframeTrack)"
                  >
                    <span>{{ t('studio.stage.ui.nextKf') }}</span>
                    <IconSvg name="chevron-right" :size="11" />
                  </button>
                </div>
                <div v-if="activeKfStatus.near" class="stage-track-setting">
                  <span>{{ t('studio.stage.ui.kfEasing') }}</span>
                  <CustomSelect
                    :model-value="activeKfStatus.near.kf.ease ?? 'linear'"
                    :options="easingOptions"
                    size="sm"
                    :aria-label="t('studio.stage.ui.kfEasing')"
                    @update:model-value="v => updateActiveKeyframeEasing(activeKeyframeTrack!, v)"
                  />
                </div>
              </div>

              <!-- Transform Sliders for V1 / V2 / V3 -->
              <div class="param-sec">
                <div class="param-sec-title">
                  <span>{{ activeKeyframeTrack === 'v1' ? t('studio.stage.ui.tractTransformTitle') : activeKeyframeTrack === 'v2' ? t('studio.stage.ui.spriteTransformTitle') : t('studio.stage.ui.subTransformTitle') }}</span>
                  <div class="ss-kf-head-right">
                    <button type="button" class="btn xs" @click="resetActorTransform(activeKeyframeTrack)">{{ t('studio.stage.ui.reset') }}</button>
                    <label v-if="selectedVisualLane === 0 && activeKeyframeTrack !== 'v3'" class="ss-vis-chk">
                      <input
                        type="checkbox"
                        :checked="activeKeyframeTrack === 'v1' ? v1Tract.visible : v2Sprite.visible"
                        @change="e => { const v = (e.target as HTMLInputElement).checked; if (activeKeyframeTrack === 'v1') v1Tract.visible = v; else v2Sprite.visible = v; commitLayerVisibility(activeKeyframeTrack!); }"
                      /> {{ t('studio.stage.ui.visible') }}
                    </label>
                  </div>
                </div>
                <div v-if="activeKeyframeTrack === 'v1'" class="editorial-card ss-v1-sync-note">
                  <span>{{ t('studio.stage.ui.currentPhone') }}</span>
                  <span v-if="activeV1Pose.segment" class="mono ss-v1-sync-live">
                    <template v-if="activeV1Pose.syllable">「{{ activeV1Pose.syllable.text }}」</template>/{{ activeV1Pose.segment.ipa }}/
                  </span>
                  <span v-else class="muted">—</span>
                </div>
                <template v-if="activeKeyframeTrack === 'v1'">
                  <CompactSlider v-model="v1Tract.x" :label="t('studio.stage.ui.posX')" :min="5" :max="95" :step="0.5" :decimals="1" :default-value="DEFAULT_TRANSFORMS.v1.x" unit="%" @change="commitTransformEdit('v1')" />
                  <CompactSlider v-model="v1Tract.y" :label="t('studio.stage.ui.posY')" :min="8" :max="94" :step="0.5" :decimals="1" :default-value="DEFAULT_TRANSFORMS.v1.y" unit="%" @change="commitTransformEdit('v1')" />
                  <CompactSlider v-model="v1Tract.scale" :label="t('studio.stage.ui.scaleRatio')" :min="0.25" :max="2.6" :step="0.02" :default-value="DEFAULT_TRANSFORMS.v1.scale" @change="commitTransformEdit('v1')" />
                  <CompactSlider v-model="v1Tract.opacity" :label="t('studio.stage.ui.opacity')" :min="0" :max="1" :step="0.02" :default-value="DEFAULT_TRANSFORMS.v1.opacity" @change="commitTransformEdit('v1')" />
                </template>
                <template v-else-if="activeKeyframeTrack === 'v2'">
                  <CompactSlider v-model="v2Sprite.x" :label="t('studio.stage.ui.posX')" :min="5" :max="95" :step="0.5" :decimals="1" :default-value="DEFAULT_TRANSFORMS.v2.x" unit="%" @change="commitTransformEdit('v2')" />
                  <CompactSlider v-model="v2Sprite.y" :label="t('studio.stage.ui.posY')" :min="8" :max="94" :step="0.5" :decimals="1" :default-value="DEFAULT_TRANSFORMS.v2.y" unit="%" @change="commitTransformEdit('v2')" />
                  <CompactSlider v-model="v2Sprite.scale" :label="t('studio.stage.ui.scaleRatio')" :min="0.25" :max="2.6" :step="0.02" :default-value="DEFAULT_TRANSFORMS.v2.scale" @change="commitTransformEdit('v2')" />
                  <CompactSlider v-model="v2Sprite.opacity" :label="t('studio.stage.ui.opacity')" :min="0" :max="1" :step="0.02" :default-value="DEFAULT_TRANSFORMS.v2.opacity" @change="commitTransformEdit('v2')" />
                </template>
                <template v-else>
                  <CompactSlider v-model="v3Sub.scale" :label="t('studio.stage.ui.scaleRatio')" :min="0.25" :max="2.6" :step="0.02" :default-value="DEFAULT_TRANSFORMS.v3.scale" @change="commitTransformEdit('v3')" />
                  <CompactSlider v-model="v3Sub.opacity" :label="t('studio.stage.ui.opacity')" :min="0" :max="1" :step="0.02" :default-value="DEFAULT_TRANSFORMS.v3.opacity" @change="commitTransformEdit('v3')" />
                  <CompactSlider v-model="v3Sub.x" :label="t('studio.stage.ui.posX')" :min="5" :max="95" :step="0.5" :decimals="1" :default-value="DEFAULT_TRANSFORMS.v3.x" unit="%" @change="commitTransformEdit('v3')" />
                  <CompactSlider v-model="v3Sub.y" :label="t('studio.stage.ui.posY')" :min="8" :max="94" :step="0.5" :decimals="1" :default-value="DEFAULT_TRANSFORMS.v3.y" unit="%" @change="commitTransformEdit('v3')" />
                </template>
              </div>
            </template>

            <!-- ===== V1 APPEARANCE + V1/V2/V3 TRANSITIONS (FX TAB) ===== -->
            <template v-if="activeKeyframeTrack && inspectorVisualTab === 'fx'">
              <div v-if="activeKeyframeTrack === 'v1'" class="param-sec">
                <div class="param-sec-title"><span>{{ t('studio.stage.ui.tractLookAnd3d') }}</span></div>
                <div class="stage-style-field">
                  <span>{{ t('studio.stage.ui.tractDimension') }}</span>
                  <div class="seg control-seg" role="group" :aria-label="t('studio.stage.ui.tractDimAria')">
                    <button
                      type="button"
                      :class="{ active: tractViewConfig.dimension === '2d' }"
                      :aria-pressed="tractViewConfig.dimension === '2d'"
                      @click="commitTractViewConfig({ dimension: '2d' }, t('studio.stage.ui.cmdSwitch2d'))"
                    >{{ t('studio.stage.ui.dim2d') }}</button>
                    <button
                      type="button"
                      :class="{ active: tractViewConfig.dimension === '3d' }"
                      :aria-pressed="tractViewConfig.dimension === '3d'"
                      @click="commitTractViewConfig({ dimension: '3d' }, t('studio.stage.ui.cmdSwitch3d'))"
                    >{{ t('studio.stage.ui.dim3d') }}</button>
                  </div>
                </div>
                <div class="stage-style-field">
                  <span>{{ t('studio.stage.ui.tractFraming') }}</span>
                  <div class="seg control-seg" role="group" :aria-label="t('studio.stage.ui.tractFramingAria')">
                    <button
                      type="button"
                      :class="{ active: tractViewConfig.headMode === 'none' }"
                      :aria-pressed="tractViewConfig.headMode === 'none'"
                      @click="commitTractViewConfig({ headMode: 'none' }, t('studio.stage.ui.cmdSwitchSagittalOnly'))"
                    >{{ t('studio.stage.ui.sagittalOnly') }}</button>
                    <button
                      type="button"
                      :class="{ active: tractViewConfig.headMode === 'head' }"
                      :aria-pressed="tractViewConfig.headMode === 'head'"
                      @click="commitTractViewConfig({ headMode: 'head' }, t('studio.stage.ui.cmdSwitchFullHead'))"
                    >{{ t('studio.stage.ui.fullHead') }}</button>
                  </div>
                </div>
                <template v-if="tractViewConfig.dimension === '3d'">
                  <div class="stage-style-field">
                    <span>{{ t('studio.stage.ui.view3dPreset') }}</span>
                    <CustomSelect
                      :model-value="tractViewConfig.view3dAngle"
                      :options="tract3dAngleOptions"
                      size="sm"
                      :aria-label="t('studio.stage.ui.view3dPreset')"
                      @update:model-value="v => commitTractViewConfig({ view3dAngle: v as StageTractViewConfig['view3dAngle'] }, t('studio.stage.ui.cmdSwitch3dAngle'))"
                    />
                  </div>
                  <CompactSlider
                    :model-value="tractViewConfig.yawDeg"
                    :label="t('studio.stage.ui.yaw3d')"
                    :min="-65"
                    :max="65"
                    :step="1"
                    :decimals="0"
                    :default-value="0"
                    unit="°"
                    @change="v => commitTractViewConfig({ yawDeg: Math.round(v) }, t('studio.stage.ui.cmdAdjust3dYaw'))"
                  />
                  <CompactSlider
                    :model-value="tractViewConfig.pitchDeg"
                    :label="t('studio.stage.ui.pitch3d')"
                    :min="-25"
                    :max="25"
                    :step="1"
                    :decimals="0"
                    :default-value="0"
                    unit="°"
                    @change="v => commitTractViewConfig({ pitchDeg: Math.round(v) }, t('studio.stage.ui.cmdAdjust3dPitch'))"
                  />
                  <p v-if="selectedTrackSpeaker.endsWith('-2D')" class="muted ss-tract-3d-note">
                    {{ t('studio.stage.ui.speaker2dFallbackNote', { speaker: selectedTrackSpeaker }) }}
                  </p>
                </template>
                <div class="stage-style-field">
                  <span>{{ t('studio.stage.ui.tractStyle') }}</span>
                  <CustomSelect :model-value="tractRenderStyle" :options="tractStyleOptions" size="sm"
                    :aria-label="t('studio.stage.ui.tractStyle')" @update:model-value="commitTractRenderStyle" />
                </div>
              </div>

              <!-- Clip-Edge Transitions for V1 / V2 / V3 -->
              <div class="param-sec ss-fx-body">
                <div class="param-sec-title">
                  <span>{{ t('studio.stage.ui.transitionsTitle', { track: activeKeyframeTrack.toUpperCase() }) }}</span>
                  <span class="mono muted">
                    {{ layerTransitions[activeKeyframeTrack].inType === 'none' && layerTransitions[activeKeyframeTrack].outType === 'none' ? t('studio.stage.ui.transDisabled') : `${layerTransitions[activeKeyframeTrack].durationMs} ms` }}
                  </span>
                </div>
                <div class="stage-track-setting">
                  <span>{{ t('studio.stage.ui.transIn') }}</span>
                  <CustomSelect
                    :model-value="layerTransitions[activeKeyframeTrack].inType"
                    :options="transitionOptions"
                    size="sm"
                    :aria-label="t('studio.stage.ui.transIn')"
                    @update:model-value="v => commitLayerTransition(activeKeyframeTrack!, { inType: v as LayerTransitionConfig['inType'] })"
                  />
                </div>
                <div class="stage-track-setting">
                  <span>{{ t('studio.stage.ui.transOut') }}</span>
                  <CustomSelect
                    :model-value="layerTransitions[activeKeyframeTrack].outType"
                    :options="transitionOptions"
                    size="sm"
                    :aria-label="t('studio.stage.ui.transOut')"
                    @update:model-value="v => commitLayerTransition(activeKeyframeTrack!, { outType: v as LayerTransitionConfig['outType'] })"
                  />
                </div>
                <CompactSlider
                  :model-value="layerTransitions[activeKeyframeTrack].durationMs"
                  :label="t('studio.stage.ui.transDuration')"
                  :min="120"
                  :max="1800"
                  :step="20"
                  :decimals="0"
                  :default-value="420"
                  unit="ms"
                  @change="v => commitLayerTransition(activeKeyframeTrack!, { durationMs: Math.round(v) })"
                />
              </div>
            </template>
          </template>

          <VoiceTransferPanel
            v-show="focusedAsset?.kind === 'audio' || (isStageAudioTrack(selectedStageTarget) && inspectorAudioTab === 'transfer') || voiceTransferForcedOpen"
            ref="voiceTransferPanel"
            :choices="voiceTransferChoices"
            :save="saveVoiceTransfer"
            :replace-clip="replaceVoiceTransfer"
          />
        </div>
      </aside>
    </div>
        <SplitPane v-model="nleH" direction="horizontal" invert :min="200" :max="680" :default-value="316" storage-key="studio-nle-h" />

        <!-- PR-Level Non-Linear Multi-Track Timeline -->
        <div class="panel ss-nle-panel" data-tour="stage-timeline" :style="{ height: `${nleH}px` }" @wheel="onTimelineWheel">
          <div class="ss-nle-bar">
            <div class="ss-nle-acts">
              <strong class="ss-nle-title"><IconSvg name="timeline" :size="14" />{{ t('studio.stage.ui.timelineTitle') }}</strong>
              <CustomSelect :model-value="''" :options="visualTrackOptions" :disabled="!visualTrackOptions.length"
                :placeholder="t('studio.stage.ui.addVisualTrack')" size="xs" @update:model-value="addVisualTrack" />
              <button type="button" class="btn xs" @click="addStageVoice"><IconSvg name="plus" :size="11" />{{ t('studio.stage.ui.addVocalTrack') }}</button>
              <span class="nle-bar-sep" aria-hidden="true" />
              <button
                type="button"
                class="btn xs"
                :aria-pressed="linkCompanions"
                :class="{ active: linkCompanions }"
                :title="t('studio.stage.ui.linkCompanionsTitle')"
                @click="linkCompanions = !linkCompanions"
              >
                <IconSvg name="layers" :size="11" />
                <span>{{ linkCompanions ? t('studio.stage.ui.linkOn') : t('studio.stage.ui.linkOff') }}</span>
              </button>
              <button
                type="button"
                class="btn xs"
                :aria-pressed="magneticSnapEnabled"
                :class="{ active: magneticSnapEnabled }"
                :title="t('studio.stage.ui.snapTitle')"
                @click="magneticSnapEnabled = !magneticSnapEnabled"
              >
                <span>{{ t('studio.stage.ui.snap') }}</span><kbd>N</kbd>
              </button>
              <span class="nle-bar-sep" aria-hidden="true" />
              <button type="button" class="btn xs" :title="t('studio.stage.ui.splitTitle')" @click="splitAtPlayhead">
                <span>{{ t('studio.stage.ui.split') }}</span><kbd>B</kbd>
              </button>
              <button type="button" class="btn xs" :disabled="!selectedTextCuts.length"
                :title="t('studio.stage.ui.splitByTextTitle')" @click="splitSelectedClip(selectedTextCuts, true)">
                {{ t('studio.stage.ui.splitByText') }}
              </button>
              <button type="button" class="btn xs" :title="t('studio.stage.ui.copyTitle')" :disabled="!selectedNleClip" @click="copySelectedClip">
                <IconSvg name="copy" :size="11" />
                <span>{{ t('studio.stage.ui.copy') }}</span>
              </button>
              <button type="button" class="btn xs" :title="t('studio.stage.ui.pasteTitle')" :disabled="!clipboardClip" @click="pasteClipboardClip">
                <span>{{ t('studio.stage.ui.paste') }}</span>
              </button>
              <button type="button" class="btn xs" :title="t('studio.stage.ui.cloneTitle')" :disabled="!selectedNleClip" @click="cloneSelectedClip">
                <span>{{ t('studio.stage.ui.clone') }}</span>
              </button>
              <button type="button" class="btn xs" :title="t('studio.stage.ui.deleteTitle')" :disabled="!selectedNleClip && selectedClipIds.size === 0" @click="deleteSelectedClip">
                <IconSvg name="trash" :size="11" />
                <span>{{ selectedClipIds.size > 1 ? t('studio.stage.ui.deleteMulti', { count: selectedClipIds.size }) : t('studio.stage.ui.deleteClip') }}</span>
              </button>
              <span v-if="selectedClipIds.size > 1" class="mono tree-tag ss-multi-badge">{{ t('studio.stage.ui.multiSelected', { count: selectedClipIds.size }) }}</span>
            </div>
            <div class="ss-nle-zoom" data-tour="stage-beat-sync">
              <button
                type="button"
                class="btn xs"
                :disabled="analyzingBeats"
                :title="t('studio.stage.ui.detectBeatsTitle')"
                @click="analyzeTimelineBeats"
              >
                <IconSvg name="waveform" :size="11" />
                <span>{{ analyzingBeats ? t('studio.stage.ui.analyzingBeats') : t('studio.stage.ui.detectBeats') }}</span>
              </button>
              <template v-if="beatGrid">
                <button
                  type="button"
                  class="btn xs"
                  :class="{ active: beatSnapEnabled }"
                  :aria-pressed="beatSnapEnabled"
                  :title="t('studio.stage.ui.beatGridToggleTitle', { bpm: beatGrid.bpm, count: beatGrid.beatsSmp.length })"
                  @click="beatSnapEnabled = !beatSnapEnabled"
                >
                  <span class="mono">{{ t('studio.stage.ui.beatGridSnap', { bpm: beatGrid.bpm }) }}</span>
                </button>
                <button type="button" class="btn xs icon-only" :title="t('studio.stage.ui.clearBeatGrid')" :aria-label="t('studio.stage.ui.clearBeatGrid')" @click="clearTimelineBeats">
                  <IconSvg name="close" :size="10" />
                </button>
              </template>
              <button type="button" class="btn xs" :aria-pressed="snapEnabled" :class="{ active: snapEnabled }" @click="snapEnabled = !snapEnabled">{{ t('studio.stage.ui.snapToFrame') }}</button>
              <button type="button" class="btn xs" @click="fitTimeline">{{ t('studio.stage.ui.fitTimeline') }}</button>
              <span class="muted">{{ t('studio.stage.ui.zoom') }}</span>
              <input
                v-model.number="zoomSliderPct"
                type="range"
                :aria-label="t('studio.stage.ui.zoomAria')"
                :title="t('studio.stage.ui.zoomTitle')"
                min="0"
                max="100"
                step="0.2"
                class="ss-zoom-sl"
                :style="{ '--fill': `${zoomSliderPct.toFixed(1)}%` }"
              />
              <span class="mono">{{ Math.round(nleZoom * 100) }}%</span>
            </div>
          </div>

          <div
            ref="timelineScroll"
            class="ss-nle-viewport"
            :class="{ 'duet-timeline': duetProject }"
            :style="{ '--track-rows': visualTimelineTracks.length + AUDIO_TRACKS.length + (duetProject ? 2 : 0) }"
            @scroll.passive="updateTimelineViewport"
          >
            <div class="ss-nle-grid">
              <div class="ss-nle-hdr-ruler mono muted">{{ t('studio.stage.ui.tracksAndLayers') }}</div>
              <div
                class="ss-nle-ruler"
                :style="{ width: `${nleCanvasWidth}px`, '--second-w': nlePxPerSec + 'px' }"
                @pointerdown="onNleRulerDown"
              >
                <div class="ss-nle-playhead-head" :style="{ left: `${smpToNleX(store.playheadSmp.value)}px` }" />
                <span
                  v-for="tick in visibleBeatTicks"
                  :key="`beat_${tick.smp}`"
                  class="ss-beat-tick"
                  :class="{ 'is-strong': tick.strong }"
                  :style="{ left: `${smpToNleX(tick.smp)}px` }"
                  aria-hidden="true"
                />
                <span
                  v-for="sec in tickSeconds"
                  :key="sec"
                  class="ss-r-tick mono muted"
                  :style="{ left: `${sec * nlePxPerSec}px` }"
                >
                  {{ formatTimecode(sec * SAMPLE_RATE_HZ).slice(0, 5) }}
                </span>
              </div>

              <!-- Sticky Left Track Headers -->
              <div class="ss-nle-hdrs">
                <div
                  class="ss-nle-sec-hdr is-visual-sec"
                  :title="t('studio.stage.ui.visualGroupTitle')"
                >
                  <IconSvg name="layers" :size="10" />
                  <span>{{ t('studio.stage.ui.visualGroupLabel') }}</span>
                </div>
                <div
                  v-for="trk in visualTimelineTracks"
                  :key="trk.key"
                  class="ss-nle-hdr-row"
                  :class="{
                    active: selectedStageTarget === trk.id && selectedVisualLane === trk.lane,
                    'is-off': !isVisualTrackVisible(trk.id, trk.lane) || !(clipsByVisualLane.get(trk.key)?.some(clip =>
                      clip.startSmp <= store.playheadSmp.value && store.playheadSmp.value < clip.endSmp)),
                    'duet-stacked': !trk.lane && duetProject && (trk.id === 'v1' || trk.id === 'v3'),
                  }"
                  :title="trk.tip"
                  role="button" tabindex="0" @keydown.enter="chooseTrack(trk.id, trk.lane)" @click="chooseTrack(trk.id, trk.lane)"
                >
                  <span class="ss-trk-dot" :style="{ background: trk.colorVar }" />
                  <span class="ss-trk-name">{{ trk.name }}</span>
                  <span class="mono muted ss-trk-tag">{{ trk.tag }}</span>
                  <div class="trk-mix-btns" @click.stop>
                    <button
                      type="button"
                      class="btn xs icon-only trk-toggle"
                      :class="{ 'is-eye-off': !isVisualTrackVisible(trk.id, trk.lane) }"
                      :aria-pressed="isVisualTrackVisible(trk.id, trk.lane)"
                      :title="isVisualTrackVisible(trk.id, trk.lane) ? t('studio.stage.ui.hideTrack', { name: trk.name }) : t('studio.stage.ui.showTrack', { name: trk.name })"
                      @click.stop="toggleVisualTrackVisible(trk.id, trk.lane)"
                    >
                      <IconSvg name="eye" :size="11" />
                    </button>
                    <button
                      v-if="trk.lane > 0"
                      type="button"
                      class="btn xs icon-only trk-toggle trk-remove"
                      :title="t('studio.stage.ui.deleteSubLaneTitle', { name: trk.name })"
                      :aria-label="t('studio.stage.ui.deleteSubLaneTitle', { name: trk.name })"
                      @click.stop="removeVisualTrackLane(trk.id, trk.lane)"
                    >
                      <IconSvg name="trash" :size="11" />
                    </button>
                  </div>
                </div>

                <div
                  class="ss-nle-sec-hdr is-audio-sec"
                  :title="t('studio.stage.ui.audioGroupTitle')"
                >
                  <IconSvg name="volume" :size="10" />
                  <span>{{ t('studio.stage.ui.audioGroupLabel') }}</span>
                </div>
                <div
                  v-for="trk in AUDIO_TRACKS"
                  :key="trk.id"
                  class="ss-nle-hdr-row"
                  :class="{ active: selectedStageTarget === trk.id, 'is-off': !activeClipsByTrack[trk.id] || trk.settings.muted }"
                  :title="trk.tip"
                  role="button" tabindex="0" @keydown.enter="chooseTrack(trk.id)" @click="chooseTrack(trk.id)"
                >
                  <span class="ss-trk-dot" :style="{ background: trk.colorVar }" />
                  <span class="ss-trk-name">{{ trk.name }}</span>
                  <div class="trk-mix-btns" @click.stop>
                    <button
                      type="button"
                      class="btn xs mono trk-ms"
                      :class="{ 'is-muted': trk.settings.muted }"
                      :aria-pressed="trk.settings.muted"
                      :title="trk.settings.muted ? t('studio.stage.ui.unmuteTrackTitle') : t('studio.stage.ui.muteTrackTitle')"
                      @click.stop="configureStageTrack(trk.id, { muted: !trk.settings.muted })"
                    >
                      M
                    </button>
                    <button
                      type="button"
                      class="btn xs mono trk-ms"
                      :class="{ 'is-solo': Boolean(trk.settings.solo) }"
                      :aria-pressed="Boolean(trk.settings.solo)"
                      :title="trk.settings.solo ? t('studio.stage.ui.unsoloTrackTitle') : t('studio.stage.ui.soloTrackTitle')"
                      @click.stop="configureStageTrack(trk.id, { solo: !trk.settings.solo })"
                    >
                      S
                    </button>
                    <button
                      v-if="canRemoveStageAudioTrack(store.project.value, trk.id, audioTrackSettings)"
                      type="button"
                      class="btn xs icon-only trk-toggle trk-remove"
                      :title="t('studio.stage.ui.deleteAudioTrackTitle', { name: trk.name })"
                      :aria-label="t('studio.stage.ui.deleteAudioTrackTitle', { name: trk.name })"
                      @click.stop="removeStageVoiceTrack(trk.id)"
                    >
                      <IconSvg name="trash" :size="11" />
                    </button>
                  </div>
                </div>
              </div>

              <!-- Scrollable Lanes Canvas -->
              <div
                ref="nleCanvasRef"
                class="ss-nle-canvas"
                :style="{ width: `${nleCanvasWidth}px`, '--second-w': nlePxPerSec + 'px' }"
              >
                <div class="ss-nle-playhead" :style="{ left: `${smpToNleX(store.playheadSmp.value)}px` }" />
                <div
                  v-if="activeSnapGuideSmp !== null"
                  class="ss-nle-snap-guide"
                  :style="{ left: `${smpToNleX(activeSnapGuideSmp)}px` }"
                  aria-hidden="true"
                />
                <div
                  v-if="marqueeBox"
                  class="ss-nle-marquee"
                  :style="{
                    left: `${marqueeBox.left}px`,
                    top: `${marqueeBox.top}px`,
                    width: `${marqueeBox.width}px`,
                    height: `${marqueeBox.height}px`,
                  }"
                  aria-hidden="true"
                />

                <!-- Visual Section Divider -->
                <div class="ss-nle-sec-lane is-visual-sec">
                  <span>{{ t('studio.stage.ui.visualGroupBanner') }}</span>
                </div>
                <div
                  v-for="trk in visualTimelineTracks"
                  :key="trk.key"
                  class="ss-nle-lane"
                  :class="{ 'duet-stacked': !trk.lane && duetProject && (trk.id === 'v1' || trk.id === 'v3'), 'lane-hidden': !isVisualTrackVisible(trk.id, trk.lane) }"
                  :data-track="trk.id"
                  :data-lane="trk.lane"
                  @dragover.prevent
                  @drop.prevent="dropOnTrack(trk.id, $event, trk.lane)"
                  @pointerdown.self="onNleLanePointerDown"
                >
                  <span v-if="!(clipsByVisualLane.get(trk.key)?.length)" class="empty-lane">
                    {{ trk.lane && (trk.id === 'v1' || trk.id === 'v3') ? t('studio.stage.ui.dropSameLane') : trk.id === 'v2' ? t('studio.stage.ui.dropSprite') : trk.id === 'v0' ? t('studio.stage.ui.dropBgVideo') : trk.id === 'v1' ? t('studio.stage.ui.autoV1Hint') : t('studio.stage.ui.autoV3Hint') }}
                  </span>
                  <div
                    v-for="clip in clipsByVisualLane.get(trk.key) ?? []"
                    :key="clip.id"
                    :data-clip-id="clip.id"
                    class="nle-clip" tabindex="0" role="button" :aria-label="clip.label" @keydown.enter="selectNleClip(clip)"
                    :class="{
                      selected: selectedNleClipId === clip.id || selectedClipIds.has(clip.id),
                      'is-collision': collisionClipIds.has(clip.id),
                      'at-playhead': clip.startSmp <= store.playheadSmp.value && store.playheadSmp.value < clip.endSmp,
                      'duet-voice-two': clip.duetVoice === 1,
                      'is-muted': clip.muted || !isVisualTrackVisible(trk.id, trk.lane),
                      'src-ipa': clipSourceKindMap.get(clip.id) === 'ipa-synth',
                      'src-reconstruct': clipSourceKindMap.get(clip.id) === 'audio-reconstruct',
                      'is-linked-peer': Boolean(highlightedGroupRootId && companionGroupMap.get(clip.id)?.rootId === highlightedGroupRootId && selectedNleClipId !== clip.id && !selectedClipIds.has(clip.id)),
                    }"
                    :style="{
                      left: `${smpToNleX(clip.startSmp)}px`,
                      width: `${Math.max(1, smpToNleX(clip.endSmp - clip.startSmp))}px`,
                      '--clip-c': clipSourceKindMap.get(clip.id) === 'audio-reconstruct' ? 'var(--teal)' : clipSourceKindMap.get(clip.id) === 'ipa-synth' ? 'var(--accent)' : trk.colorVar,
                    }"
                    @pointerenter="hoveredClipId = clip.id"
                    @pointerleave="hoveredClipId === clip.id && (hoveredClipId = null)"
                    @pointerdown="startClipMove(clip, $event)"
                    @contextmenu.prevent="openClipContextMenu(clip, $event)"
                  >
                    <div class="nle-trim left" :title="t('studio.stage.ui.trimLeft')" @pointerdown="startClipTrim(clip, 'left', $event)" />
                    <span
                      v-if="companionGroupMap.get(clip.id)"
                      class="clip-group-pill mono"
                      :style="{ '--grp-c': companionGroupMap.get(clip.id)!.color }"
                      :title="companionGroupMap.get(clip.id)!.tooltip"
                    >
                      {{ companionGroupMap.get(clip.id)!.badge }}
                    </span>
                    <span
                      v-if="clipSourceKindMap.get(clip.id)"
                      class="clip-src-pill"
                      :class="clipSourceKindMap.get(clip.id) === 'audio-reconstruct' ? 'is-reconstruct' : 'is-ipa'"
                    >
                      {{ clipSourceKindMap.get(clip.id) === 'audio-reconstruct' ? t('studio.stage.ui.badgeReconstruct') : t('studio.stage.ui.badgeIpaSynth') }}
                    </span>
                    <span class="nle-clip-lbl">{{ clip.label }}</span>
                    <template v-if="trk.id === 'v1'">
                      <button v-for="k in v1Markers.get(clip.id)" :key="k.t" type="button" class="tract-marker"
                        :class="{ 'is-dense': k.dense }" :style="{ left: smpToNleX(k.t - clip.sourceStartSmp) + 'px' }"
                        :title="k.dense ? k.label : t('studio.stage.ui.phoneKfPrefix', { label: k.label })"
                        @pointerdown.stop @click.stop="seek(clip.startSmp + k.t - clip.sourceStartSmp); selectNleClip(clip)" />
                    </template>
                    <template v-if="trk.id === 'v3'">
                      <span v-for="syl in timelineSyllables.get(clip.id)" :key="syl.id" class="clip-syllable" :style="{ left: smpToNleX(syl.start_smp - clip.sourceStartSmp) + 'px' }">{{ syl.text }}</span>
                    </template>
                    <div class="nle-trim right" :title="t('studio.stage.ui.trimRight')" @pointerdown="startClipTrim(clip, 'right', $event)" />
                  </div>

                  <!-- Draggable & Right-Clickable CSS Diamond Keyframe Markers on V1 / V2 / V3 (main & overridden sub-lanes) -->
                  <template v-if="isKeyframedTrack(trk.id)">
                    <button
                      v-for="(kf, kIdx) in getLaneKeyframes(trk.id, trk.lane)"
                      :key="`${trk.key}_kf_${kf.t_smp}_${kIdx}`"
                      type="button"
                      class="nle-kf-dot"
                      :class="{
                        active: isKeyframeAtPlayhead(trk.id, kf, trk.lane),
                        dragging: draggingKfKey === `${trk.id}/${trk.lane}/${kf.t_smp}`,
                      }"
                      :style="{ left: `${Math.max(5, smpToNleX(kf.t_smp))}px` }"
                      :title="t('studio.stage.ui.kfMarkerTitle', { name: trk.name, tc: formatTimecode(kf.t_smp) })"
                      @pointerdown.stop="startNleKeyframeDrag(trk.id, trk.lane, kf, $event)"
                      @contextmenu.prevent.stop="openKeyframeContextMenu(trk.id, trk.lane, kf, $event)"
                      @keydown="onKeyframeDotKeyDown(trk.id, trk.lane, kf, $event)"
                    />
                  </template>
                </div>

                <!-- Audio Mix Section Divider -->
                <div class="ss-nle-sec-lane is-audio-sec">
                  <span>{{ t('studio.stage.ui.audioGroupBanner') }}</span>
                </div>
                <div
                  v-for="trk in AUDIO_TRACKS"
                  :key="trk.id"
                  class="ss-nle-lane"
                  :class="{ 'lane-hidden': trk.settings.muted }"
                  :data-track="trk.id"
                  @dragover.prevent
                  @drop.prevent="dropOnTrack(trk.id, $event)"
                  @pointerdown.self="onNleLanePointerDown"
                >
                  <span v-if="!(clipsByAudioTrack.get(trk.id)?.length)" class="empty-lane">
                    {{ trk.id === 'a3' ? t('studio.stage.ui.dropMusic') : t('studio.stage.ui.dropVocal') }}
                  </span>
                  <div
                    v-for="clip in clipsByAudioTrack.get(trk.id) ?? []"
                    :key="clip.id"
                    :data-clip-id="clip.id"
                    class="nle-clip" tabindex="0" role="button" :aria-label="clip.label" @keydown.enter="selectNleClip(clip)"
                    :class="{
                      selected: selectedNleClipId === clip.id || selectedClipIds.has(clip.id),
                      'is-collision': collisionClipIds.has(clip.id),
                      'at-playhead': clip.startSmp <= store.playheadSmp.value && store.playheadSmp.value < clip.endSmp,
                      'is-muted': clip.muted || trk.settings.muted,
                      'src-ipa': clipSourceKindMap.get(clip.id) === 'ipa-synth',
                      'src-reconstruct': clipSourceKindMap.get(clip.id) === 'audio-reconstruct',
                      'is-linked-peer': Boolean(highlightedGroupRootId && companionGroupMap.get(clip.id)?.rootId === highlightedGroupRootId && selectedNleClipId !== clip.id && !selectedClipIds.has(clip.id)),
                    }"
                    :style="{
                      left: `${smpToNleX(clip.startSmp)}px`,
                      width: `${Math.max(1, smpToNleX(clip.endSmp - clip.startSmp))}px`,
                      '--clip-c': clipSourceKindMap.get(clip.id) === 'audio-reconstruct' ? 'var(--teal)' : clipSourceKindMap.get(clip.id) === 'ipa-synth' ? 'var(--accent)' : trk.colorVar,
                    }"
                    @pointerenter="hoveredClipId = clip.id"
                    @pointerleave="hoveredClipId === clip.id && (hoveredClipId = null)"
                    @pointerdown="startClipMove(clip, $event)"
                    @contextmenu.prevent="openClipContextMenu(clip, $event)"
                  >
                    <div class="nle-trim left" :title="t('studio.stage.ui.trimLeft')" @pointerdown="startClipTrim(clip, 'left', $event)" />
                    <span
                      v-if="companionGroupMap.get(clip.id)"
                      class="clip-group-pill mono"
                      :style="{ '--grp-c': companionGroupMap.get(clip.id)!.color }"
                      :title="companionGroupMap.get(clip.id)!.tooltip"
                    >
                      {{ companionGroupMap.get(clip.id)!.badge }}
                    </span>
                    <span
                      v-if="clipSourceKindMap.get(clip.id)"
                      class="clip-src-pill"
                      :class="clipSourceKindMap.get(clip.id) === 'audio-reconstruct' ? 'is-reconstruct' : 'is-ipa'"
                    >
                      {{ clipSourceKindMap.get(clip.id) === 'audio-reconstruct' ? t('studio.stage.ui.badgeReconstruct') : t('studio.stage.ui.badgeIpaSynth') }}
                    </span>
                    <span class="nle-clip-lbl">{{ clip.label }}</span>
                    <AudioWaveform
                      v-if="clip.assetId && clipVisibleWaveRange(clip)"
                      class="clip-wave"
                      :asset-id="clip.assetId"
                      :start-smp="clip.sourceStartSmp"
                      :duration-smp="clip.endSmp - clip.startSmp"
                      :visible-start-smp="clipVisibleWaveRange(clip)!.start"
                      :visible-end-smp="clipVisibleWaveRange(clip)!.end"
                    />
                    <StageClipGainOverlay
                      v-if="clip.gainPoints?.length"
                      :points="clip.gainPoints"
                      :source-start-smp="clip.sourceStartSmp"
                      :duration-smp="clip.endSmp - clip.startSmp"
                    />
                    <button v-for="point in visibleStageGainPoints(clip.gainPoints, clip.sourceStartSmp, clip.sourceStartSmp + clip.endSmp - clip.startSmp)"
                      :key="point.source_smp" type="button" class="clip-gain-marker"
                      :style="{ left: smpToNleX(point.source_smp - clip.sourceStartSmp) + 'px' }"
                      :aria-label="t('studio.stage.ui.gainKfAria', { pct: Math.round(point.gain * 100) })"
                      @pointerdown.stop @click.stop="selectNleClip(clip); seek(clip.startSmp + point.source_smp - clip.sourceStartSmp)"
                      @keydown.enter.stop />
                    <template v-if="isStageVocalTrack(trk.id)">
                      <span v-for="syl in timelineSyllables.get(clip.id)" :key="syl.id" class="clip-syllable" translate="no" :style="{ left: smpToNleX(syl.start_smp - clip.sourceStartSmp) + 'px' }">{{ syl.ipa.join('') }}</span>
                    </template>
                    <div class="nle-trim right" :title="t('studio.stage.ui.trimRight')" @pointerdown="startClipTrim(clip, 'right', $event)" />
                  </div>
                </div>
              </div>
            </div>
          </div>
        </div>

    <StageContextMenu
      :open="Boolean(contextMenuState && contextMenuItems.length)"
      :x="contextMenuState?.x ?? 0"
      :y="contextMenuState?.y ?? 0"
      :items="contextMenuItems"
      @select="runContextMenuItem"
      @close="closeClipContextMenu"
    />
  </div>
</template>

<style scoped>
.ss-shell {
  flex: 1;
  min-width: 0;
  min-height: 0;
  display: flex;
  flex-direction: column;
  overflow: hidden;
}

.ss-body-row {
  flex: 1;
  min-width: 0;
  min-height: 0;
  display: flex;
  padding: var(--pad-shell);
  gap: 2px;
  overflow: auto hidden;
}

.ss-directory,
.ss-right {
  flex: none;
  min-width: 0;
  min-height: 0;
}

.ss-directory-empty {
  display: grid;
  justify-items: start;
  padding: 10px;
}

.stage-style-field { display: grid; gap: 4px; margin: 0 0 8px; }
.ss-tract-3d-note { margin: 0 0 8px; font-size: 0.8rem; line-height: 1.45; }
.stage-jitter { display: grid; gap: 8px; margin: 8px 0; }
.stage-jitter-values { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 5px; }
.stage-jitter-values label { display: grid; gap: 3px; min-width: 0; font-size: 0.916667rem; }
.stage-jitter-values input { min-width: 0; box-sizing: border-box; width: 100%; }
.stage-color-jitter-body { display: grid; gap: 6px; }
.ss-jitter-palettes { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 5px; }
.ss-jitter-pal-opt { display: flex; align-items: center; gap: 6px; justify-content: flex-start; min-width: 0; }
.ss-jitter-swatch { flex: none; width: 28px; height: 10px; border-radius: var(--r-pill); border: 1px solid var(--border); }
.stage-jitter-seed-row label { display: grid; gap: 3px; font-size: 0.916667rem; max-width: 112px; }

/* PR-Level Non-Linear Multi-Track Timeline */
.ss-nle-panel {
  flex: none;
  margin: 0;
  min-height: 196px;
}

.ss-nle-bar {
  flex: none;
  min-height: 36px;
  padding: 4px 10px;
  border-bottom: 1px solid var(--panel-border);
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 5px 8px;
  font-size: 0.875rem;
}

.ss-nle-acts,
.ss-nle-zoom {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 4px;
}

.ss-nle-title {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  font-size: 0.95rem;
  font-weight: 700;
  border-right: 1px solid var(--border);
  padding-right: 10px;
  margin-right: 4px;
}

.ss-nle-bar kbd {
  display: inline-flex;
  align-items: center;
  height: 14px;
  padding: 0 3px;
  color: var(--muted);
  border: 1px solid var(--border);
  border-radius: 2px;
  font-size: 0.75rem;
}

.ss-zoom-sl {
  width: 72px !important;
  height: 14px !important;
}

.ss-nle-viewport {
  flex: 1;
  min-height: 0;
  overflow: auto;
  position: relative;
  scrollbar-width: thin;
}

.ss-nle-grid {
  display: grid;
  grid-template-columns: 206px minmax(max-content, 1fr);
  min-width: 100%;
  width: max-content;
}

.ss-nle-hdr-ruler {
  position: sticky;
  top: 0;
  left: 0;
  z-index: var(--z-popover);
  height: 24px;
  padding: 0 10px;
  display: flex;
  align-items: center;
  font-size: 0.791667rem;
  border-right: 1px solid var(--panel-border);
  border-bottom: 1px solid var(--panel-border);
  background: var(--sidebar);
}

.ss-nle-ruler {
  position: sticky;
  top: 0;
  z-index: var(--z-sticky);
  min-width: 100%;
  height: 24px;
  border-bottom: 1px solid var(--panel-border);
  background: var(--app);
  background-image: repeating-linear-gradient(90deg, var(--border) 0 1px, transparent 1px calc(var(--second-w) / 4));
  background-size: 100% 4px;
  background-position: left bottom;
  background-repeat: no-repeat;
  cursor: pointer;
}

.ss-nle-playhead-head {
  position: absolute;
  top: 0;
  bottom: 0;
  width: 1.5px;
  background: var(--danger);
  z-index: var(--z-sticky);
  pointer-events: none;
}

.ss-nle-playhead-head::before {
  content: '';
  position: absolute;
  top: 0;
  left: -4px;
  width: 10px;
  height: 11px;
  background: var(--danger);
  clip-path: polygon(0 0, 100% 0, 100% 60%, 50% 100%, 0 60%);
}

.ss-r-tick {
  position: absolute;
  top: 4px;
  font-size: 0.8rem;
  font-weight: 500;
  padding-left: 5px;
  border-left: 1px solid var(--border);
  pointer-events: none;
}

.ss-nle-hdrs {
  position: sticky;
  left: 0;
  z-index: var(--z-sticky);
  border-right: 1px solid var(--panel-border);
  background: color-mix(in srgb, var(--sidebar) 92%, var(--panel));
}

.ss-nle-hdr-row {
  height: var(--lane-height);
  padding: 0 8px 0 10px;
  border-bottom: 1px solid color-mix(in srgb, var(--panel-border) 60%, transparent);
  display: flex;
  align-items: center;
  gap: 6px;
  font-size: 0.875rem;
  cursor: pointer;
}

.ss-nle-hdr-row:hover,
.ss-nle-hdr-row.active {
  background: var(--selected);
  color: var(--accent);
  font-weight: 600;
}

.ss-nle-hdr-row.is-off .ss-trk-dot { opacity: 0.35; }
.ss-nle-hdr-row.is-off .ss-trk-name { opacity: 0.65; }

.ss-trk-dot {
  width: 3px;
  height: 15px;
  border-radius: 1px;
  flex: none;
}

.ss-trk-name {
  flex: 1;
  min-width: 0;
  font-size: 0.875rem;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.ss-trk-tag { font-size: 0.733333rem; }

.ss-nle-canvas {
  position: relative;
  min-width: 100%;
}

.ss-nle-playhead {
  position: absolute;
  top: 0;
  bottom: 0;
  width: 1.5px;
  background: var(--danger);
  z-index: var(--z-sticky);
  pointer-events: none;
}

.ss-nle-lane {
  height: var(--lane-height);
  position: relative;
  border-bottom: 1px solid color-mix(in srgb, var(--panel-border) 55%, transparent);
  background: repeating-linear-gradient(90deg, var(--border) 0 1px, transparent 1px var(--second-w));
}

.ss-nle-lane.lane-hidden { opacity: 0.56; }

.nle-clip {
  position: absolute;
  top: 3px;
  bottom: 3px;
  border-radius: max(2px, calc(var(--r-ctrl) / 2));
  background: color-mix(in srgb, var(--clip-c) 19%, var(--panel));
  border: 1px solid color-mix(in srgb, var(--clip-c) 52%, var(--border));
  border-inline-start: 3px solid var(--clip-c);
  padding: 2px 8px 2px 7px;
  display: flex;
  align-items: start;
  gap: 4px;
  cursor: grab;
  overflow: hidden;
}

.nle-clip.selected {
  background: color-mix(in srgb, var(--clip-c) 34%, var(--selected));
  border-color: var(--accent);
  outline: 1px solid var(--clip-c);
  box-shadow: inset 0 0 0 1px var(--panel);
}

.nle-clip.at-playhead {
  border-color: color-mix(in srgb, var(--clip-c) 92%, var(--text));
}

.nle-clip-lbl {
  color: var(--text);
  font-size: 0.85rem;
  line-height: 14px;
  font-weight: 600;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.nle-trim {
  position: absolute;
  top: 0;
  bottom: 0;
  width: 6px;
  cursor: col-resize;
  z-index: var(--z-base);
}

.nle-trim.left { left: 0; }
.nle-trim.right { right: 0; }
.nle-trim:hover { background: var(--accent); }

/* Clickable Pure-CSS Diamond Keyframe Markers on V1 / V2 / V3 Lanes */
.nle-kf-dot {
  position: absolute;
  top: 50%;
  width: 8px;
  height: 8px;
  padding: 0;
  border: 1.5px solid var(--panel);
  border-radius: 1px;
  background: var(--warning);
  transform: translate(-50%, -50%) rotate(45deg);
  cursor: pointer;
  z-index: var(--z-base);
  box-shadow: 0 1px 3px color-mix(in srgb, var(--shadow-ink) 40%, transparent);
  transition: transform var(--dur-fast), background-color var(--dur-fast), border-color var(--dur-fast);
}

.nle-kf-dot::before {
  content: '';
  position: absolute;
  inset: -9px;
}

.nle-kf-dot:hover {
  transform: translate(-50%, -50%) rotate(45deg) scale(1.25);
  background: var(--accent);
}

.nle-kf-dot.active {
  background: var(--teal);
  border-color: var(--on-accent);
  transform: translate(-50%, -50%) rotate(45deg) scale(1.22);
  box-shadow: 0 0 0 2px color-mix(in srgb, var(--teal) 36%, transparent);
}

/* Right Inspector */
.ss-insp-body {
  display: flex;
  flex-direction: column;
  gap: 8px;
  padding: 10px 12px;
}

.ss-oor-card {
  border-color: color-mix(in srgb, var(--warning) 62%, var(--border));
  background: color-mix(in srgb, var(--warning) 12%, var(--panel));
  gap: 6px;
  font-size: 0.875rem;
}

.ss-oor-head {
  display: flex;
  align-items: center;
  gap: 5px;
  font-weight: 600;
  color: var(--warning);
}

.ss-oor-empty { font-size: 0.833333rem; }

.ss-kf-sec {
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.ss-kf-head-right {
  display: inline-flex;
  align-items: center;
  gap: 6px;
}

.ss-kf-status {
  display: flex;
  align-items: center;
  gap: 6px;
  font-size: 0.833333rem;
  padding: 4px 7px;
  border-radius: var(--r-ctrl);
  background: color-mix(in srgb, var(--app) 58%, transparent);
  border: 1px solid var(--panel-border);
}

.ss-kf-status-txt {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.kf-inline-diamond,
.kf-btn-diamond {
  width: 6.5px;
  height: 6.5px;
  flex: none;
  display: inline-block;
  transform: rotate(45deg);
  border: 1.5px solid currentColor;
  background: transparent;
  border-radius: 1px;
}

.kf-inline-diamond { color: var(--warning); }
.kf-inline-diamond.filled { color: var(--teal); background: var(--teal); }
.kf-btn-diamond.filled { background: currentColor; }

.ss-kf-btns {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 4px;
}

.ss-kf-btns .btn { justify-content: center; gap: 4px; }

.ss-v1-sync-note { font-size: 0.85rem; gap: 2px; margin-bottom: 6px; }
.ss-v1-sync-live { color: var(--teal); font-weight: 600; }

/* Rich Vocal Inspector */
.ss-a1-live-tag {
  color: var(--teal);
  border-color: color-mix(in srgb, var(--teal) 50%, var(--border));
}

.ss-a1-syl-list { display: flex; flex-wrap: wrap; gap: 5px; }

.ss-a1-syl-card {
  flex: 0 1 auto;
  padding: 4px 5px;
  border-radius: var(--r-ctrl);
  border: 1px solid var(--panel-border);
  background: color-mix(in srgb, var(--app) 52%, transparent);
  display: flex;
  flex-direction: column;
  gap: 3px;
}

.ss-a1-syl-card.selected {
  border-color: color-mix(in srgb, var(--accent) 68%, var(--border));
  background: color-mix(in srgb, var(--selected) 68%, transparent);
}

.ss-a1-syl-hdr {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: 4px;
}

.ss-a1-syl-txt { font-size: 0.916667rem; font-weight: 700; }
.ss-a1-syl-tone { font-size: 0.75rem; }
.ss-a1-seg-row { display: flex; flex-wrap: wrap; gap: 3px; }

.ss-a1-chip {
  min-width: 24px;
  height: 21px;
  padding: 0 6px;
  border-radius: max(3px, calc(var(--r-ctrl) - 2px));
  border: 1px solid var(--border);
  background: var(--panel);
  color: var(--text);
  font-size: 0.916667rem;
  line-height: 1;
  cursor: pointer;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  transition: border-color var(--dur-fast), background-color var(--dur-fast), box-shadow var(--dur-fast);
}

.ss-a1-chip:hover { border-color: var(--accent); }
.ss-a1-chip.selected { background: var(--selected); border-color: var(--accent); color: var(--accent); font-weight: 700; }
.ss-a1-chip.playing { border-color: var(--teal); box-shadow: 0 0 0 1.5px color-mix(in srgb, var(--teal) 45%, transparent); color: var(--teal); font-weight: 700; }

.ss-a1-seg-meta {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px;
  font-size: 0.816667rem;
  color: var(--muted);
  margin-bottom: 6px;
}

.ss-stop-badge {
  padding: 1px 5px;
  border-radius: 3px;
  background: color-mix(in srgb, var(--warning) 16%, transparent);
  color: var(--warning);
  border: 1px solid color-mix(in srgb, var(--warning) 45%, transparent);
  font-weight: 600;
}

.ss-a1-audition { width: 100%; justify-content: center; margin-bottom: 7px; }

.ss-a1-subhead {
  display: flex;
  align-items: center;
  justify-content: space-between;
  font-size: 0.833333rem;
  font-weight: 600;
  color: var(--muted);
  margin: 7px 0 4px;
}

.ss-jp-preview {
  margin: 0;
  padding: 6px 8px;
  border-radius: var(--r-ctrl);
  background: var(--panel);
  border: 1px solid var(--panel-border);
  font-size: 0.916667rem;
  white-space: pre-wrap;
  word-break: break-all;
}

.ss-v0-status { font-size: 0.875rem; margin: 0 0 6px; color: var(--muted); }

.ss-check-row {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
  font-size: 0.9rem;
  margin-bottom: 6px;
}

.ss-check-row label,
.ss-vis-chk {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  cursor: pointer;
}

.duet-stacked.ss-nle-hdr-row,
.duet-stacked.ss-nle-lane { height: calc(2 * var(--lane-height)); }
.duet-stacked .nle-clip { bottom: auto; height: calc(var(--lane-height) - 6px); }
.duet-stacked .nle-clip.duet-voice-two { top: calc(var(--lane-height) + 3px); }
.nle-clip.is-muted { opacity: 0.58; }

.duet-controls { display: grid; gap: 7px; margin: 8px 0; }
.duet-controls label { display: flex; gap: 6px; align-items: center; font-size: 0.875rem; }
.duet-controls .inp { flex: 1; min-width: 0; }

.ss-shell { --lane-height: calc(34px * var(--track-row-scale)); gap: 0; padding: 0 8px 8px; }
.ss-commandbar { min-height: 36px; display: flex; align-items: center; gap: 8px; padding: 3px 4px; }
.sequence-identity, .ss-format, .p-head strong { display: inline-flex; align-items: center; gap: 8px; }
.sequence-identity { min-width: 0; }
.sequence-identity strong { font-size: 1rem; font-weight: 650; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.sequence-identity svg { color: var(--accent); }
.ss-format { font-size: 0.833333rem; color: var(--muted); }
.ss-format i { width: 3px; height: 3px; border-radius: 100%; background: currentColor; }
.ss-title-field { display: inline-flex; align-items: center; gap: 6px; min-width: 0; flex: 0 1 260px; margin-left: 4px; }
.ss-title-label { font-size: 0.875rem; color: var(--muted); white-space: nowrap; flex: none; }
.ss-title-input { width: 100%; min-width: 128px; min-height: 24px; height: 26px; padding: 2px 8px; font-size: 0.916667rem; }
.inp.is-locate-flash {
  border-color: var(--accent);
  box-shadow: 0 0 0 3px color-mix(in srgb, var(--accent) 34%, transparent);
  background: color-mix(in srgb, var(--accent) 8%, var(--panel));
  transition: border-color var(--dur-med) var(--ease-out-expo), box-shadow var(--dur-med) var(--ease-out-expo), background-color var(--dur-med) var(--ease-out-expo);
}
.ss-toolbar-spacer { flex: 1; }
.ss-body-row { padding: 0; gap: 0; }
.ss-stage-panel { padding: 0; min-height: 170px; align-items: stretch; justify-content: stretch; }
.ss-shell .p-head { padding: 0 10px; min-height: 34px; flex: none; }
.p-head strong { font-size: 0.95rem; font-weight: 650; }
.asset-count { color: var(--muted); font-size: 0.833333rem; font-weight: 400; }
.asset-header-actions { display: flex; align-items: center; gap: 4px; }
.asset-tools { display: flex; gap: 6px; align-items: center; }
.asset-view-switch { display: flex; gap: 3px; flex: none; }
.asset-search { display: flex; flex: 1; min-width: 0; align-items: center; gap: 6px; border: 1px solid var(--border); background: var(--app); color: var(--muted); border-radius: var(--r-ctrl); padding: 0 7px; }
.asset-search:focus-within { outline: 2px solid var(--accent); outline-offset: 1px; }
.asset-search svg { flex: none; }
.asset-search input { width: 100%; min-width: 0; min-height: 26px; border: 0; padding: 0; background: transparent; outline: none; color: var(--text); }
.asset-scroll { flex: 1; min-height: 0; overflow: auto; scrollbar-width: thin; padding: 2px; }
.asset-items { display: grid; align-content: start; }
.asset-items-grid { gap: 6px; grid-template-columns: repeat(auto-fill, minmax(min(100%, 74px), 1fr)); }
.asset-items-list { gap: 2px; grid-template-columns: minmax(0, 1fr); }
.ss-asset-row { min-width: 0; border: 1px solid transparent; background: transparent; border-radius: var(--r-ctrl); color: var(--text); text-align: start; cursor: pointer; }
.asset-items-grid .ss-asset-row { display: grid; grid-template-columns: minmax(0, 1fr); gap: 4px; padding: 4px; border-color: var(--border); }
.asset-items-list .ss-asset-row { min-height: 26px; display: flex; align-items: center; gap: 7px; padding: 2px 6px; }
.asset-list-icon { flex: none; color: var(--muted); }
.ss-asset-row:hover, .ss-asset-row.active { border-color: var(--accent); background: var(--selected); }
.ss-asset-row:focus-visible { outline: 2px solid var(--accent); outline-offset: -2px; }
.ss-asset-name { font-size: 0.875rem; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.asset-thumb { position: relative; aspect-ratio: 1; display: grid; place-items: center; color: var(--violet); background: color-mix(in srgb, var(--violet) 12%, var(--panel)); border-radius: max(2px, calc(var(--r-ctrl) / 2)); overflow: hidden; }
.asset-thumb[data-kind="audio"] { color: var(--teal); background: color-mix(in srgb, var(--teal) 12%, var(--panel)); }
.asset-thumb > img { position: absolute; inset: 0; width: 100%; height: 100%; object-fit: contain; background: var(--rail); pointer-events: none; }
.asset-empty { margin: 8px 4px; font-size: 0.916667rem; }
.asset-action { align-self: start; max-width: 100%; }
.drop-target { background: transparent; border: 1px dashed var(--border); color: var(--muted); display: flex; justify-content: center; align-items: center; gap: 6px; width: 100%; min-height: 52px; border-radius: var(--r-ctrl); cursor: pointer; font-size: 0.916667rem; }
.drop-target:hover { border-color: var(--accent); color: var(--accent); }
.ss-stage-viewport { flex: 1; min-height: 0; padding: 10px; background: color-mix(in srgb, var(--text) 6%, var(--rail)); }
.scene-error { position: absolute; inset: 0; display: grid; place-items: center; color: var(--on-accent); z-index: var(--z-sticky); pointer-events: none; }
.composited .stage-v2-sprite img { opacity: 0; }
.stage-v1-bounded { transform: none; width: auto; height: auto; }
.stage-base-matte {
  position: absolute;
  inset: 0;
  background-color: var(--app);
  background-image:
    linear-gradient(color-mix(in srgb, var(--text) 6%, transparent) 1px, transparent 1px),
    linear-gradient(90deg, color-mix(in srgb, var(--text) 6%, transparent) 1px, transparent 1px),
    radial-gradient(ellipse at 44% 44%, color-mix(in srgb, var(--teal) 22%, var(--panel)), transparent 68%);
  background-size: 5% 8.89%, 5% 8.89%, 100% 100%;
}
.monitor-transport { flex: none; display: grid; grid-template-columns: 1fr auto 1fr; align-items: center; gap: 10px; min-height: 40px; padding: 0 12px; border-top: 1px solid var(--border); }
.monitor-time { display: inline-flex; align-items: baseline; gap: 5px; font-size: 0.95rem; font-weight: 600; color: var(--accent); }
.monitor-time small, .monitor-format { font-size: 0.833333rem; font-weight: 400; color: var(--muted); }
.monitor-format { min-width: 0; overflow: hidden; text-align: right; text-overflow: ellipsis; white-space: nowrap; }
.transport-buttons { display: flex; align-items: center; gap: 3px; }
.inspector-track, .clip-range, .ss-nle-zoom, kbd { font-family: var(--font-mono); font-variant-numeric: tabular-nums; }
.inspector-track { color: var(--accent); font-size: 0.833333rem; }
.inspect-title, .inspect-selection h3 { margin: 2px 0 6px; font-size: 1.083333rem; line-height: 1.35; overflow-wrap: anywhere; }
.inspect-selection > small { font-size: 0.833333rem; color: var(--muted); display: block; }
.clip-range { display: flex; gap: 12px; border-bottom: 1px solid var(--border); padding-bottom: 10px; margin-bottom: 8px; }
.clip-range span { display: grid; gap: 3px; font: 10px var(--font-ui); color: var(--muted); }
.clip-range b { font: 11px var(--font-mono); letter-spacing: 0.03em; color: var(--text); }
.source-preview { display: block; width: 100%; max-height: 200px; object-fit: contain; margin: 6px 0; }
.stage-audio-inspector { display: grid; gap: 6px; }
.stage-track-setting { display: grid; gap: 4px; color: var(--muted); font-size: 0.875rem; }
.stage-track-setting .inp { width: 100%; min-width: 0; }
.stage-mix-fields, .stage-voice-actions { display: flex; flex-wrap: wrap; align-items: center; gap: 5px 8px; }
.stage-mix-fields label { display: flex; align-items: center; gap: 4px; font-size: 0.875rem; }
.stage-mix-fields input[type="number"] { inline-size: 74px; min-inline-size: 74px; box-sizing: border-box; padding-inline: 7px; appearance: textfield; font-variant-numeric: tabular-nums; }
.stage-mix-fields input[type="number"]::-webkit-inner-spin-button,
.stage-mix-fields input[type="number"]::-webkit-outer-spin-button { appearance: none; margin: 0; }

/* Slim Section Dividers & Track M/S/Eye/Remove Controls */
.ss-nle-sec-hdr,
.ss-nle-sec-lane {
  height: 16px;
  display: flex;
  align-items: center;
  gap: 5px;
  font-size: 0.75rem;
  font-weight: 600;
  border-bottom: 1px solid var(--border);
  white-space: nowrap;
  overflow: hidden;
}
.ss-nle-sec-hdr { padding: 0 8px; }
.ss-nle-sec-hdr.is-visual-sec,
.ss-nle-sec-lane.is-visual-sec {
  color: var(--accent);
  background: color-mix(in srgb, var(--accent) 9%, var(--sidebar));
}
.ss-nle-sec-hdr.is-audio-sec,
.ss-nle-sec-lane.is-audio-sec {
  color: var(--teal);
  background: color-mix(in srgb, var(--teal) 10%, var(--sidebar));
  border-top: 1px solid var(--border);
}
.ss-nle-sec-lane { padding: 0 10px; font-weight: 500; color: var(--muted); }
.trk-mix-btns { display: inline-flex; align-items: center; gap: 2px; flex: none; }
.trk-ms,
.trk-toggle {
  height: 18px;
  min-width: 18px;
  padding: 0 3px;
  font-size: 0.75rem;
  font-weight: 700;
  line-height: 1;
}
.trk-ms.is-muted {
  background: color-mix(in srgb, var(--danger) 22%, var(--panel));
  border-color: var(--danger);
  color: var(--danger);
}
.trk-ms.is-solo {
  background: color-mix(in srgb, var(--warning) 24%, var(--panel));
  border-color: var(--warning);
  color: var(--warning);
}
.trk-toggle.is-eye-off { opacity: 0.48; border-style: dashed; }
.trk-remove:hover {
  border-color: var(--danger);
  color: var(--danger);
  background: color-mix(in srgb, var(--danger) 14%, var(--panel));
}
.btn.danger-outline {
  color: var(--danger);
  border-color: color-mix(in srgb, var(--danger) 48%, var(--border));
}
.btn.danger-outline:hover:not(:disabled) {
  background: color-mix(in srgb, var(--danger) 14%, var(--panel));
  border-color: var(--danger);
}

/* Source Provenance Badges & Linked Peer Highlighting */
.asset-items .ss-asset-row[data-source="ipa-synth"] { border-inline-start: 3px solid var(--accent); }
.asset-items .ss-asset-row[data-source="audio-reconstruct"] { border-inline-start: 3px solid var(--teal); }
.asset-thumb[data-src="ipa-synth"] { color: var(--accent); background: color-mix(in srgb, var(--accent) 14%, var(--panel)); }
.asset-thumb[data-src="audio-reconstruct"] { color: var(--teal); background: color-mix(in srgb, var(--teal) 16%, var(--panel)); }
.asset-src-badge {
  display: inline-flex;
  align-items: center;
  gap: 3px;
  height: 18px;
  padding: 0 5px;
  border-radius: 4px;
  font-size: 0.791667rem;
  font-weight: 600;
  white-space: nowrap;
  flex: none;
}
.asset-src-badge.is-ipa {
  color: var(--accent);
  background: color-mix(in srgb, var(--accent) 14%, var(--panel));
  border: 1px solid color-mix(in srgb, var(--accent) 45%, var(--border));
}
.asset-src-badge.is-reconstruct {
  color: var(--teal);
  background: color-mix(in srgb, var(--teal) 16%, var(--panel));
  border: 1px solid color-mix(in srgb, var(--teal) 52%, var(--border));
}
.inspect-sel-meta { display: flex; align-items: center; justify-content: space-between; gap: 6px; }
.inspect-sel-meta small { font-size: 0.833333rem; color: var(--muted); }
.nle-clip.src-ipa { border-inline-start: 3.5px solid var(--accent); }
.nle-clip.src-reconstruct { border-inline-start: 3.5px solid var(--teal); }
.nle-clip.is-linked-peer {
  border-color: var(--teal);
  box-shadow: 0 0 0 1.5px color-mix(in srgb, var(--teal) 55%, transparent);
}
.clip-group-pill {
  flex: none;
  height: 14px;
  padding: 0 4px;
  border-radius: 3px;
  font-size: 0.75rem;
  line-height: 14px;
  font-weight: 700;
  color: var(--grp-c, var(--teal));
  background: color-mix(in srgb, var(--grp-c, var(--teal)) 18%, var(--panel));
  border: 1px solid color-mix(in srgb, var(--grp-c, var(--teal)) 52%, var(--border));
}
.clip-src-pill {
  flex: none;
  height: 14px;
  padding: 0 4px;
  border-radius: 3px;
  font-size: 0.75rem;
  line-height: 14px;
  font-weight: 600;
  white-space: nowrap;
}
.clip-src-pill.is-ipa { color: var(--accent); background: color-mix(in srgb, var(--accent) 16%, var(--panel)); }
.clip-src-pill.is-reconstruct { color: var(--teal); background: color-mix(in srgb, var(--teal) 18%, var(--panel)); }
.clip-wave { position: absolute; inset: auto 0 0; height: 16px; color: var(--clip-c); }
.clip-gain-marker {
  position: absolute;
  top: 53%;
  width: 8px;
  height: 8px;
  z-index: var(--z-base);
  padding: 0;
  border: 1px solid var(--panel);
  border-radius: 1px;
  background: var(--accent);
  transform: translate(-50%, -50%) rotate(45deg);
  cursor: pointer;
}
.clip-gain-marker:focus-visible { outline: 2px solid var(--text); }
.clip-syllable {
  position: absolute;
  bottom: 0;
  font: 10px var(--font-ipa);
  color: var(--muted);
  height: 13px;
  border-left: 1px solid color-mix(in srgb, var(--clip-c) 50%, var(--border));
  padding-left: 6px;
  pointer-events: none;
}
.empty-lane {
  position: absolute;
  top: 50%;
  left: 10px;
  transform: translateY(-50%);
  color: var(--muted);
  font-size: 0.833333rem;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
  max-width: calc(100% - 20px);
  pointer-events: none;
}
.tract-marker {
  position: absolute;
  bottom: 2px;
  width: 8px;
  height: 8px;
  padding: 0;
  transform: rotate(45deg);
  background: var(--teal);
  border: 1px solid var(--panel);
  cursor: pointer;
}
.tract-marker.is-dense {
  bottom: 3px;
  width: 5px;
  height: 5px;
  border-radius: 50%;
  opacity: 0.65;
  transform: none;
}
.ss-clip-ctx-menu {
  position: fixed;
  z-index: var(--z-modal);
  min-width: 184px;
}
.ss-ctx-danger { color: var(--danger); }
.ss-fx-details {
  display: flex;
  flex-direction: column;
  gap: 6px;
}
.ss-fx-summary {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 6px;
  cursor: pointer;
  font-size: 0.875rem;
  font-weight: 650;
  color: var(--text);
  list-style: none;
}
.ss-fx-summary::-webkit-details-marker { display: none; }
.ss-fx-body {
  display: flex;
  flex-direction: column;
  gap: 7px;
  padding-top: 4px;
}
.ss-beat-tick {
  position: absolute;
  bottom: 0;
  width: 1.5px;
  height: 7px;
  background: color-mix(in srgb, var(--teal) 72%, transparent);
  pointer-events: none;
}
.ss-beat-tick.is-strong {
  width: 2px;
  height: 12px;
  background: var(--warning);
}
.ss-insp-tabs {
  width: 100%;
}
.ss-insp-tabs > button {
  flex: 1;
}
.ss-baked-card {
  border-color: color-mix(in srgb, var(--warning) 58%, var(--border));
  background: color-mix(in srgb, var(--warning) 10%, var(--panel));
  gap: 5px;
  font-size: 0.85rem;
}
.ss-baked-head {
  display: flex;
  align-items: center;
  gap: 5px;
  font-weight: 600;
  color: var(--warning);
}
.ss-baked-desc {
  margin: 0;
  font-size: 0.8rem;
  line-height: 1.45;
}
.ss-sublane-card {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 6px;
  font-size: 0.833333rem;
}
.ss-sub-reveal-sel {
  margin-bottom: 10px;
}
.ss-color-presets {
  display: flex;
  flex-wrap: wrap;
  gap: 4px;
  margin-bottom: 7px;
}
.ss-color-row {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 6px;
  margin-bottom: 6px;
}
.ss-color-chip {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 6px;
  padding: 3px 7px;
  border: 1px solid var(--border);
  border-radius: var(--r-ctrl);
  background: var(--app);
  font-size: 0.833333rem;
  color: var(--muted);
  cursor: pointer;
}
.ss-color-chip input[type="color"],
.ss-stroke-picker {
  inline-size: 24px;
  block-size: 18px;
  padding: 0;
  border: 1px solid var(--border);
  border-radius: max(2px, calc(var(--r-ctrl) / 2));
  background: transparent;
  cursor: pointer;
}
.nle-bar-sep {
  width: 1px;
  height: 16px;
  margin: 0 2px;
  background: var(--border);
  flex: none;
}
.ss-multi-badge {
  color: var(--accent);
  border-color: color-mix(in srgb, var(--accent) 45%, var(--border));
}
.ss-nle-snap-guide {
  position: absolute;
  top: 0;
  bottom: 0;
  width: 1px;
  border-left: 1px dashed var(--teal);
  z-index: var(--z-sticky);
  pointer-events: none;
}
.ss-nle-marquee {
  position: absolute;
  border: 1px solid var(--accent);
  background: color-mix(in srgb, var(--accent) 16%, transparent);
  border-radius: 2px;
  z-index: var(--z-sticky);
  pointer-events: none;
}
.nle-clip.is-collision {
  border-color: var(--danger);
  outline: 1.5px solid var(--danger);
  background: color-mix(in srgb, var(--danger) 28%, var(--panel));
}
.nle-kf-dot.dragging {
  transform: translate(-50%, -50%) rotate(45deg) scale(1.38);
  background: var(--accent);
  border-color: var(--on-accent);
}
</style>
