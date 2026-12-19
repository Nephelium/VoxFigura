<script setup lang="ts">
import { onBeforeUnmount, ref } from 'vue';
import IconSvg from '@/components/common/IconSvg.vue';
import StageVideo from './StageVideo.vue';
import { formatTimecode } from '@/components/research/research-utils';
import { getCurrentPageScale } from '@/styles/skin-registry';
import type { StageCaptionBounds } from './stage-caption';
import type { NleClip, StageTargetId } from './nle-timeline';
import { RESIZE_CORNERS, type ActorTransform, type KeyframedTrackId, type ResizeCorner, type StudioAssetItem } from './stage-types';
import { useI18n } from '@/i18n';

const { t } = useI18n();

const props = defineProps<{
  showSafeMargin: boolean;
  sharedScene: boolean;
  sceneError: string;
  isV0Visible: boolean;
  isV1Visible: boolean;
  isV2Visible: boolean;
  activeVideo: StudioAssetItem | undefined;
  activeVideoTimeSmp: number;
  activeSprite: StudioAssetItem | undefined;
  v0Opacity: number;
  v0Scale: number;
  v0Muted: boolean;
  v1Tract: ActorTransform;
  v2Sprite: ActorTransform;
  v3Sub: ActorTransform;
  selectedStageTarget: StageTargetId;
  selectedNleClipId: string | null;
  tractBounds: readonly StageCaptionBounds[];
  subtitleBounds: readonly StageCaptionBounds[];
  titleBounds?: StageCaptionBounds | null;
  tractLabelForClip: (clipId?: string) => string;
  activeV1Ipa?: string;
  resizingTarget: KeyframedTrackId | null;
  playheadSmp: number;
  durationSmp: number;
  transportRunning: boolean;
  transportBusy: boolean;
  transportFocus: NleClip | null;
  importingArrangement: boolean;
  snapGuides: { xPct: number | null; yPct: number | null };
}>();

const emit = defineEmits<{
  'update:showSafeMargin': [value: boolean];
  backdropClick: [event: MouseEvent];
  actorDrag: [target: KeyframedTrackId, event: PointerEvent, clipId?: string];
  actorResize: [target: KeyframedTrackId, corner: ResizeCorner, event: PointerEvent, clipId?: string];
  actorContextMenu: [target: KeyframedTrackId, event: MouseEvent, clipId?: string];
  actorNudge: [target: KeyframedTrackId, dxPct: number, dyPct: number, clipId?: string];
  subtitleDblClick: [clipId?: string];
  titleClick: [];
  videoFrame: [source: HTMLVideoElement | HTMLCanvasElement | null];
  seek: [smp: number];
  step: [frames: number];
  togglePlay: [];
}>();

const stageBoxRef = ref<HTMLDivElement | null>(null);
const sceneCanvas = ref<HTMLCanvasElement | null>(null);
const stageVideoRef = ref<InstanceType<typeof StageVideo> | null>(null);

function boundsBox(bounds: StageCaptionBounds) {
  return {
    left: 100 * bounds.left + '%',
    top: 100 * bounds.top + '%',
    width: 100 * (bounds.right - bounds.left) + '%',
    height: 100 * (bounds.bottom - bounds.top) + '%',
  };
}

function onActorKeyDown(target: KeyframedTrackId, event: KeyboardEvent, clipId?: string): void {
  if (event.ctrlKey || event.metaKey || event.altKey) return;
  const step = event.shiftKey ? 2 : 0.5;
  if (event.key === 'ArrowLeft') { event.preventDefault(); event.stopPropagation(); emit('actorNudge', target, -step, 0, clipId); }
  else if (event.key === 'ArrowRight') { event.preventDefault(); event.stopPropagation(); emit('actorNudge', target, step, 0, clipId); }
  else if (event.key === 'ArrowUp') { event.preventDefault(); event.stopPropagation(); emit('actorNudge', target, 0, -step, clipId); }
  else if (event.key === 'ArrowDown') { event.preventDefault(); event.stopPropagation(); emit('actorNudge', target, 0, step, clipId); }
}

function getStageRect(): DOMRect | null {
  return stageBoxRef.value?.getBoundingClientRect() ?? null;
}

function getPageScale(): number {
  return getCurrentPageScale();
}

onBeforeUnmount(() => {
  emit('videoFrame', null);
});

defineExpose({
  stageBoxRef,
  sceneCanvas,
  stageVideoRef,
  getStageRect,
  getPageScale,
  getVideoFrameSource: () => stageVideoRef.value?.getFrameSource() ?? null,
});
</script>

<template>
  <div class="ss-center">
    <div class="panel ss-stage-panel" data-tour="stage-monitor">
      <div class="p-head monitor-head">
        <strong><IconSvg name="stage" :size="14" />{{ t('studio.monitor.title') }}</strong>
        <button
          class="btn xs"
          type="button"
          :aria-pressed="showSafeMargin"
          :class="{ active: showSafeMargin }"
          @click="emit('update:showSafeMargin', !showSafeMargin)"
        >
          <IconSvg name="grid" :size="12" />{{ t('studio.monitor.safeMargin') }}
        </button>
      </div>
      <div class="ss-stage-viewport">
        <div
          ref="stageBoxRef"
          class="stage-16x9-box"
          :class="{ composited: sharedScene }"
          @click="emit('backdropClick', $event)"
        >
          <!-- Hidden synchronized video decoder feeding the unified single-canvas pipeline -->
          <StageVideo
            v-if="isV0Visible && activeVideo?.url"
            ref="stageVideoRef"
            :key="activeVideo.id"
            class="stage-v0-media"
            :headless="sharedScene"
            :src="activeVideo.url"
            :time-smp="activeVideoTimeSmp"
            :playing="transportRunning"
            :muted="!!transportFocus || v0Muted"
            :style="!sharedScene ? { opacity: v0Opacity, transform: 'scale(' + v0Scale + ')' } : undefined"
            @frame="emit('videoFrame', $event)"
          />
          <div
            v-else-if="!sharedScene && isV0Visible && !activeVideo"
            class="stage-base-matte"
            :style="{ opacity: v0Opacity, transform: 'scale(' + v0Scale + ')' }"
          />

          <canvas
            ref="sceneCanvas"
            class="stage-v0-media stage-scene-canvas"
            :width="transportRunning ? 960 : 1280"
            :height="transportRunning ? 540 : 720"
            :aria-label="t('studio.monitor.canvasAria')"
          />

          <span v-if="sceneError" class="scene-error">{{ sceneError }}</span>

          <!-- Safe Margin Frame (5% horizontal & vertical) -->
          <div v-if="showSafeMargin" class="stage-safe-frame" aria-hidden="true" />

          <!-- Smart Center & Safe-Margin Alignment Guides while dragging actors -->
          <div
            v-if="snapGuides.xPct !== null"
            class="stage-snap-guide is-vertical"
            :style="{ left: `${snapGuides.xPct}%` }"
            aria-hidden="true"
          />
          <div
            v-if="snapGuides.yPct !== null"
            class="stage-snap-guide is-horizontal"
            :style="{ top: `${snapGuides.yPct}%` }"
            aria-hidden="true"
          />

          <!-- Clickable Poster Title Hotspot (placed below V1/V2/V3 actors so drags always win on overlap) -->
          <button
            v-if="titleBounds"
            type="button"
            class="stage-title-hotspot"
            :style="boundsBox(titleBounds)"
            :aria-label="t('studio.monitor.editTitleAria')"
            :title="t('studio.monitor.editTitleTooltip')"
            @click.stop="emit('titleClick')"
          />

          <!-- V1 Vocal Tract Actor(s) -->
          <template v-if="isV1Visible && tractBounds.length">
            <div
              v-for="(bounds, i) in tractBounds"
              :key="bounds.clipId ?? `v1_${i}`"
              tabindex="0"
              class="stage-actor stage-v1-tract stage-v1-bounded"
              :class="{
                selected: selectedStageTarget === 'v1' && (!bounds.clipId || selectedNleClipId === bounds.clipId || tractBounds.length === 1),
                resizing: resizingTarget === 'v1',
              }"
              :style="{ ...boundsBox(bounds), opacity: v1Tract.opacity, '--inv-scale': '1' }"
              @pointerdown="emit('actorDrag', 'v1', $event, bounds.clipId)"
              @contextmenu.prevent.stop="emit('actorContextMenu', 'v1', $event, bounds.clipId)"
              @keydown="onActorKeyDown('v1', $event, bounds.clipId)"
              @click.stop
            >
              <template v-if="selectedStageTarget === 'v1' && (!bounds.clipId || selectedNleClipId === bounds.clipId || tractBounds.length === 1)">
                <span class="actor-handle-tag mono">
                  {{ tractLabelForClip(bounds.clipId) }}<template v-if="activeV1Ipa"> · /{{ activeV1Ipa }}/</template><template v-if="resizingTarget === 'v1'"> · {{ Math.round(v1Tract.scale * 100) }}%</template>
                </span>
                <button
                  v-for="corner in RESIZE_CORNERS"
                  :key="`v1_${bounds.clipId ?? i}_${corner}`"
                  type="button"
                  class="stage-resize-handle"
                  :class="`corner-${corner}`"
                  :title="t('studio.monitor.resizeV1Title', { pct: Math.round(v1Tract.scale * 100) })"
                  @pointerdown="emit('actorResize', 'v1', corner, $event, bounds.clipId)"
                  @click.stop
                />
              </template>
            </div>
          </template>
          <div
            v-else-if="isV1Visible"
            tabindex="0"
            class="stage-actor stage-v1-tract"
            :class="{ selected: selectedStageTarget === 'v1', resizing: resizingTarget === 'v1' }"
            :style="{
              left: `${v1Tract.x}%`,
              top: `${v1Tract.y}%`,
              opacity: v1Tract.opacity,
              transform: `translate(-50%, -50%) scale(${v1Tract.scale})`,
              '--inv-scale': (1 / Math.max(0.25, v1Tract.scale)).toFixed(4),
            }"
            @pointerdown="emit('actorDrag', 'v1', $event)"
            @contextmenu.prevent.stop="emit('actorContextMenu', 'v1', $event)"
            @keydown="onActorKeyDown('v1', $event)"
            @click.stop
          >
            <template v-if="selectedStageTarget === 'v1'">
              <span class="actor-handle-tag mono">
                {{ t('studio.monitor.v1Actor') }}<template v-if="activeV1Ipa"> · /{{ activeV1Ipa }}/</template><template v-if="resizingTarget === 'v1'"> · {{ Math.round(v1Tract.scale * 100) }}%</template>
              </span>
              <button
                v-for="corner in RESIZE_CORNERS"
                :key="`v1_${corner}`"
                type="button"
                class="stage-resize-handle"
                :class="`corner-${corner}`"
                :title="t('studio.monitor.resizeV1Title', { pct: Math.round(v1Tract.scale * 100) })"
                @pointerdown="emit('actorResize', 'v1', corner, $event)"
                @click.stop
              />
            </template>
          </div>

          <!-- V2 Image Sprite Actor -->
          <div
            v-if="isV2Visible"
            tabindex="0"
            class="stage-actor stage-v2-sprite"
            :class="{ selected: selectedStageTarget === 'v2', resizing: resizingTarget === 'v2' }"
            :style="{
              left: `${v2Sprite.x}%`,
              top: `${v2Sprite.y}%`,
              opacity: v2Sprite.opacity,
              transform: `translate(-50%, -50%) scale(${v2Sprite.scale})`,
              '--inv-scale': (1 / Math.max(0.25, v2Sprite.scale)).toFixed(4),
            }"
            @pointerdown="emit('actorDrag', 'v2', $event)"
            @contextmenu.prevent.stop="emit('actorContextMenu', 'v2', $event)"
            @keydown="onActorKeyDown('v2', $event)"
            @click.stop
          >
            <img :src="activeSprite?.url" :alt="activeSprite?.name" class="sprite-img" draggable="false" />
            <template v-if="selectedStageTarget === 'v2'">
              <span class="actor-handle-tag mono">
                {{ t('studio.monitor.v2Sprite') }}<template v-if="resizingTarget === 'v2'"> · {{ Math.round(v2Sprite.scale * 100) }}%</template>
              </span>
              <button
                v-for="corner in RESIZE_CORNERS"
                :key="`v2_${corner}`"
                type="button"
                class="stage-resize-handle"
                :class="`corner-${corner}`"
                :title="t('studio.monitor.resizeV2Title', { pct: Math.round(v2Sprite.scale * 100) })"
                @pointerdown="emit('actorResize', 'v2', corner, $event)"
                @click.stop
              />
            </template>
          </div>

          <!-- V3 Subtitle Layer (supports double-click to edit lyric inline in inspector) -->
          <div
            v-for="(bounds, i) in subtitleBounds"
            :key="bounds.clipId ?? `v3_${i}`"
            tabindex="0"
            class="stage-actor stage-v3-sub"
            :class="{
              selected: selectedStageTarget === 'v3' && (!bounds.clipId || selectedNleClipId === bounds.clipId || subtitleBounds.length === 1),
              resizing: resizingTarget === 'v3',
            }"
            :style="boundsBox(bounds)"
            @pointerdown="emit('actorDrag', 'v3', $event, bounds.clipId)"
            @contextmenu.prevent.stop="emit('actorContextMenu', 'v3', $event, bounds.clipId)"
            @dblclick.stop="emit('subtitleDblClick', bounds.clipId)"
            @keydown="onActorKeyDown('v3', $event, bounds.clipId)"
            @click.stop
          >
            <template v-if="selectedStageTarget === 'v3' && (!bounds.clipId || selectedNleClipId === bounds.clipId || subtitleBounds.length === 1)">
              <span class="actor-handle-tag mono">
                {{ t('studio.monitor.v3Sub') }}<template v-if="resizingTarget === 'v3'"> · {{ Math.round(v3Sub.scale * 100) }}%</template>
              </span>
              <button
                v-for="corner in RESIZE_CORNERS"
                :key="`v3_${bounds.clipId ?? i}_${corner}`"
                type="button"
                class="stage-resize-handle"
                :class="`corner-${corner}`"
                :title="t('studio.monitor.resizeV3Title', { pct: Math.round(v3Sub.scale * 100) })"
                @pointerdown="emit('actorResize', 'v3', corner, $event, bounds.clipId)"
                @click.stop
              />
            </template>
          </div>
        </div>
      </div>

      <div class="monitor-transport">
        <span class="mono monitor-time">{{ formatTimecode(playheadSmp) }} <small>/ {{ formatTimecode(durationSmp) }}</small></span>
        <div class="transport-buttons">
          <button type="button" class="btn sm icon-only" :title="t('studio.monitor.toStartTitle')" @click="emit('seek', 0)"><IconSvg name="arrow-left" :size="14" /></button>
          <button type="button" class="btn sm icon-only" :title="t('studio.monitor.prevFrameTitle')" @click="emit('step', -1)"><IconSvg name="chevron-left" :size="14" /></button>
          <button
            type="button"
            class="btn sm icon-only primary"
            :title="transportBusy ? t('studio.monitor.cancelPrepTitle') : transportRunning ? t('studio.monitor.pauseTitle') : t('studio.monitor.playSeqTitle')"
            :aria-label="transportBusy ? t('studio.monitor.cancelPrepTitle') : transportRunning ? t('studio.monitor.pauseAria') : t('studio.monitor.playSeqAria')"
            :aria-busy="transportBusy"
            @click="emit('togglePlay')"
          >
            <IconSvg :name="transportRunning || transportBusy ? 'stop' : 'play'" :size="14" />
          </button>
          <button type="button" class="btn sm icon-only" :title="t('studio.monitor.nextFrameTitle')" @click="emit('step', 1)"><IconSvg name="chevron-right" :size="14" /></button>
        </div>
        <span v-if="importingArrangement" class="muted monitor-format" role="status">{{ t('studio.monitor.importing') }}</span>
        <span v-else-if="transportFocus" class="muted monitor-format" role="status" :title="transportFocus.label">
          {{ transportBusy ? t('studio.monitor.preparingClip') : t('studio.monitor.auditioningClip') }} · {{ transportFocus.track.toUpperCase() }} {{ transportFocus.label }}
        </span>
        <span v-else-if="transportBusy" class="muted monitor-format" role="status">{{ t('studio.monitor.preparingSeq') }}</span>
        <span v-else class="mono monitor-format">16:9</span>
      </div>
    </div>
  </div>
</template>

<style scoped>
.ss-center { flex: 1; min-width: 300px; min-height: 0; display: flex; flex-direction: column; gap: 0; }
.ss-stage-panel { flex: 1; padding: 0; min-height: 170px; align-items: stretch; justify-content: stretch; }
.p-head { padding: 0 10px; min-height: 34px; flex: none; }
.p-head strong { display: inline-flex; align-items: center; gap: 8px; font-size: 0.95rem; font-weight: 650; }
.ss-stage-viewport {
  flex: 1;
  width: 100%;
  height: 100%;
  min-width: 0;
  min-height: 0;
  container-type: size;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 10px;
  background: color-mix(in srgb, var(--text) 6%, var(--rail));
}

.stage-16x9-box {
  position: relative;
  isolation: isolate;
  width: min(100cqw, calc(100cqh * 16 / 9));
  height: min(100cqh, calc(100cqw * 9 / 16));
  aspect-ratio: 16 / 9;
  background: var(--app);
  border-radius: max(4px, calc(var(--r-panel) - 2px));
  border: 1px solid var(--border);
  overflow: hidden;
}

.stage-v0-media { position: absolute; inset: 0; width: 100%; height: 100%; object-fit: cover; pointer-events: none; }
.stage-scene-canvas { position: absolute; inset: 0; }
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

.stage-safe-frame {
  position: absolute;
  inset: 5% 5%;
  border: 1px dashed color-mix(in srgb, var(--on-accent) 45%, var(--border));
  border-radius: 4px;
  pointer-events: none;
}

.stage-snap-guide {
  position: absolute;
  pointer-events: none;
  background: var(--teal);
  opacity: 0.85;
}
.stage-snap-guide.is-vertical { top: 0; bottom: 0; width: 1px; transform: translateX(-0.5px); }
.stage-snap-guide.is-horizontal { left: 0; right: 0; height: 1px; transform: translateY(-0.5px); }

.stage-title-hotspot {
  position: absolute;
  padding: 0;
  border: 1.5px dashed transparent;
  border-radius: var(--r-ctrl);
  background: transparent;
  cursor: text;
  transition: border-color var(--dur-fast), background-color var(--dur-fast), box-shadow var(--dur-fast);
}
.stage-title-hotspot:hover {
  border-color: color-mix(in srgb, var(--accent) 75%, transparent);
  background: color-mix(in srgb, var(--accent) 8%, transparent);
}
.stage-title-hotspot:focus-visible {
  outline: none;
  border-color: var(--accent);
  background: color-mix(in srgb, var(--accent) 10%, transparent);
  box-shadow: 0 0 0 2px color-mix(in srgb, var(--accent) 32%, transparent);
}

.stage-actor {
  position: absolute;
  cursor: move;
  border: 1.5px solid transparent;
  border-radius: var(--r-ctrl);
  transition: border-color var(--dur-fast);
  user-select: none;
  touch-action: none;
}
.stage-actor:hover { border-color: color-mix(in srgb, var(--accent) 65%, transparent); }
.stage-actor.selected {
  border-color: var(--teal);
  box-shadow: 0 0 0 2px color-mix(in srgb, var(--teal) 28%, transparent);
}
.stage-actor:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
.stage-v1-tract { width: 48%; height: 62%; }
.stage-v2-sprite { width: 19%; }
.sprite-img { width: 100%; height: auto; display: block; pointer-events: none; }

.actor-handle-tag {
  position: absolute;
  bottom: calc(100% + 4px);
  left: 0;
  padding: 2px 5px;
  border-radius: 3px;
  color: var(--on-accent);
  background: color-mix(in srgb, var(--teal) 78%, var(--app));
  font-size: 0.833333rem;
  line-height: 1.2;
  white-space: nowrap;
  pointer-events: none;
  transform: scale(var(--inv-scale, 1));
  transform-origin: left bottom;
}

.stage-resize-handle {
  position: absolute;
  width: 18px;
  height: 18px;
  padding: 0;
  border: 0;
  background: transparent;
  z-index: var(--z-base);
  display: grid;
  place-items: center;
  transform: translate(-50%, -50%) scale(var(--inv-scale, 1));
}
.stage-resize-handle::after {
  content: '';
  width: 8.5px;
  height: 8.5px;
  border-radius: 2px;
  background: var(--panel);
  border: 1.8px solid var(--teal);
  box-shadow: var(--ctrl-shadow);
  transition: transform var(--dur-fast), background-color var(--dur-fast), border-color var(--dur-fast);
}
.stage-resize-handle:hover::after,
.stage-actor.resizing .stage-resize-handle::after {
  transform: scale(1.22);
  border-color: var(--accent);
  background: var(--selected);
}
.stage-resize-handle.corner-nw { top: 0; left: 0; cursor: nwse-resize; }
.stage-resize-handle.corner-ne { top: 0; left: 100%; cursor: nesw-resize; }
.stage-resize-handle.corner-sw { top: 100%; left: 0; cursor: nesw-resize; }
.stage-resize-handle.corner-se { top: 100%; left: 100%; cursor: nwse-resize; }

.monitor-transport {
  flex: none;
  display: grid;
  grid-template-columns: 1fr auto 1fr;
  align-items: center;
  gap: 10px;
  min-height: 40px;
  padding: 0 12px;
  border-top: 1px solid var(--border);
}
.monitor-time { display: inline-flex; align-items: baseline; gap: 5px; font-size: 0.95rem; font-weight: 600; color: var(--accent); }
.monitor-time small, .monitor-format { font-size: 0.833333rem; font-weight: 400; color: var(--muted); }
.monitor-format { min-width: 0; overflow: hidden; text-align: right; text-overflow: ellipsis; white-space: nowrap; }
.transport-buttons { display: flex; align-items: center; gap: 3px; }
</style>
