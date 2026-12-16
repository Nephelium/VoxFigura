<script setup lang="ts">
import { computed, onBeforeUnmount, ref, shallowRef, watch } from 'vue';
import { SAMPLE_RATE_HZ, type Clip } from '@vocalcut/core';
import CompactSlider from '@/components/common/CompactSlider.vue';
import IconSvg from '@/components/common/IconSvg.vue';
import SendAudioMenu, { type SendAudioMenuItem } from '@/components/common/SendAudioMenu.vue';
import VocalTractViewport from '@/components/common/VocalTractViewport.vue';
import ExploreProsodyEditor from './ExploreProsodyEditor.vue';
import {
  tractArray19ToRecord,
  useWorkbenchStore,
} from '@/stores/workbench';
import type { VoiceRenderMode } from '@/data/voice-renderer';
import { trackFrameAt, type AnnotationTractFrame } from '@/components/research/annotation-edit';
import { referenceRegisterRatio } from '@/components/research/annotation-audio';
import { renderSpeakerF0 } from '@/components/research/annotation-reference-context';
import { effectiveSpeakerBaseF0Hz, speakerReferenceRevision } from '@/data/synthesis-speaker';
import { textPoseSource } from '@/data/ipa-pose-source';
import { textProsodyEnabled } from '@/data/prosody-model';
import { loadDefaultIpaPoses } from '@/data/ipa-pose-sets';
import { preloadPtbIpaPresets, resolvePtbIpaPose } from '@/data/ptb-ipa-presets';
import { phoneTraits } from '@/data/ipa-segments';
import { createVoicePlaybackBus, voicePlaybackGain } from '@/data/voice-playback-gain';
import { synthesisGainMode } from '@/data/voice-renderer';
import { splitIpaToPhonemes } from '@/components/research/research-utils';
import { canSynthesizeQuickIpa } from '@/components/research/quick-ipa';
import { audioBufferFile, buildClipTextGridForHandoff, sendWorkspaceAudio, type AudioDestination } from '@/data/workspace-transfer';
import * as cardSession from '@/components/phonetic-card/session';
import { buildSourcePronunciationWithProsody, formatSourceIpaForSynthesis } from './source-pronunciation';
import { normalizeSourceIpa, stripBracketsAndNormalizeIpa, stripVoqsTagsForPreview } from './explore-content';
import { cloneExploreClip } from './prosody-edit-helpers';

export interface ExploreAuditionTarget {
  ipa: string;
  label?: string;
  autoPlay?: boolean;
  seq: number;
}

const props = defineProps<{
  active: boolean;
  target: ExploreAuditionTarget | null;
  suggestedIpa?: { ipa: string; label: string } | null;
}>();

const emit = defineEmits<{
  collapse: [];
  'pin-ab': [payload: { side: 'A' | 'B'; ipa: string; label: string; buffer: AudioBuffer; clip: Clip }];
}>();

const wb = useWorkbenchStore();
const ipaInput = ref('');
const titleLabel = ref('');
const synthMode = ref<VoiceRenderMode>('neural');
const enable3d = ref(false);
const isRendering = ref(false);
const isPlaying = ref(false);
const statusText = ref('点击左侧任意音标即可在此试听');
const errorText = ref('');

const baselineClip = shallowRef<Clip | null>(null);
const editedClip = shallowRef<Clip | null>(null);
const prosodyUndoStack = shallowRef<Clip[]>([]);
const prosodyRedoStack = shallowRef<Clip[]>([]);
const renderedBuffer = shallowRef<AudioBuffer | null>(null);
const tractFrames = shallowRef<AnnotationTractFrame[]>([]);
const animatedParams = shallowRef(wb.currentTractParams.value);
const playheadSmp = ref(0);
const playbackGainRate = ref(100);

let audioCtx: AudioContext | null = null;
let activeSource: AudioBufferSourceNode | null = null;
let activeGain: GainNode | null = null;
let activeBus: ReturnType<typeof createVoicePlaybackBus> | null = null;
let playRafId = 0;
let playToken = 0;
let renderAbort: AbortController | null = null;
let prosodyDebounceTimer: number | null = null;
let lastLoadedSeq = 0;
let speakerResynthPending = false;

const activeSpeaker = computed(() => wb.project.value.voices[wb.activeVoiceId.value]?.speaker ?? 'JD2');
const activeVoiceRefF0 = computed(() => wb.project.value.voices[wb.activeVoiceId.value]?.f0_ref_hz ?? 165);
const speechRegisterRatio = computed(() =>
  referenceRegisterRatio(activeVoiceRefF0.value, renderSpeakerF0(synthMode.value)),
);

const sendMenuItems = computed<SendAudioMenuItem[]>(() => {
  const disabled = !renderedBuffer.value || !editedClip.value || isRendering.value;
  return [
    {
      id: 'm27Align',
      label: '发送到声道重建',
      icon: 'reconstruct',
      disabled,
      title: '将当前音频与对齐边界送入声道重建页进行三视图解剖与精修',
    },
    {
      id: 'annotation',
      label: '发送到标注页',
      icon: 'timeline',
      disabled,
      title: '将当前音频、音素时长与手绘 F0 曲线送入语音合成与标注页',
    },
    {
      id: 'arranger',
      label: '发送到编曲工作台',
      icon: 'piano',
      disabled,
      title: '将当前音素与音频送入编曲工作台编辑旋律与节奏',
    },
    {
      id: 'studio',
      label: '发送到剪辑',
      icon: 'stage',
      disabled,
      title: '将当前音频与声道轨迹发送到多轨剪辑',
    },
    {
      id: 'mixer',
      label: '发送到发声调音台（单人调制）',
      icon: 'sliders',
      dividerBefore: true,
      disabled,
      title: '将当前音频与对齐边界送入发声调音台进行单人发声态调制',
    },
    {
      id: 'mixerA',
      label: '发送到发声调音台 · 说话人 A',
      icon: 'sliders',
      badge: 'A',
      disabled,
      title: '将当前音频送入发声调音台双人器官混合的说话人 A 槽位',
    },
    {
      id: 'mixerB',
      label: '发送到发声调音台 · 说话人 B',
      icon: 'sliders',
      badge: 'B',
      disabled,
      title: '将当前音频送入发声调音台双人器官混合的说话人 B 槽位',
    },
    {
      id: 'continuumA',
      label: '发送到连续统端点 A',
      icon: 'sliders',
      badge: 'A',
      dividerBefore: true,
      disabled,
      title: '送入声道连续统实验室端点 A',
    },
    {
      id: 'continuumB',
      label: '发送到连续统端点 B',
      icon: 'sliders',
      badge: 'B',
      disabled,
      title: '送入声道连续统实验室端点 B',
    },
  ];
});

function stopAudioOnly(): void {
  playToken++;
  cancelAnimationFrame(playRafId);
  playRafId = 0;
  isPlaying.value = false;
  if (activeSource) {
    try {
      activeSource.stop();
      activeSource.disconnect();
    } catch {
      // ignore
    }
    activeSource = null;
  }
  if (activeGain) {
    try {
      activeGain.disconnect();
    } catch {
      // ignore
    }
    activeGain = null;
  }
  activeBus?.dispose();
  activeBus = null;
  playheadSmp.value = 0;
}

function stopAllWork(): void {
  renderAbort?.abort();
  renderAbort = null;
  if (prosodyDebounceTimer !== null) {
    window.clearTimeout(prosodyDebounceTimer);
    prosodyDebounceTimer = null;
  }
  stopAudioOnly();
}

function playBufferWithTractSync(buf: AudioBuffer): void {
  stopAudioOnly();
  const token = ++playToken;
  const ctx = (audioCtx ??= new AudioContext());
  void ctx.resume().then(() => {
    if (token !== playToken || ctx.state === 'closed' || audioCtx !== ctx) return;
    const src = ctx.createBufferSource();
    const gain = ctx.createGain();
    let voiceBus: ReturnType<typeof createVoicePlaybackBus> | null = null;
    src.buffer = buf;
    const userGain = Math.max(0.2, Math.min(1.5, playbackGainRate.value / 100));
    if (synthesisGainMode.value === 'peak') {
      voiceBus = createVoicePlaybackBus(ctx);
      voiceBus.input.gain.value = voicePlaybackGain(buf) * userGain;
      src.connect(gain).connect(voiceBus.input);
    } else {
      gain.gain.value = userGain;
      src.connect(gain).connect(ctx.destination);
    }
    activeSource = src;
    activeGain = gain;
    activeBus = voiceBus;
    isPlaying.value = true;
    const startTime = ctx.currentTime;
    const totalSamples = editedClip.value?.end_smp ?? Math.round(buf.duration * SAMPLE_RATE_HZ);
    const frames = tractFrames.value;

    const tick = () => {
      if (!isPlaying.value || activeSource !== src) return;
      const elapsedSec = ctx.currentTime - startTime;
      const frac = Math.max(0, Math.min(1, elapsedSec / Math.max(0.05, buf.duration)));
      playheadSmp.value = Math.round(frac * totalSamples);
      if (frames.length) {
        const frame = trackFrameAt(frames, frac);
        if (frame) animatedParams.value = tractArray19ToRecord(frame.params);
      }
      if (frac < 1) {
        playRafId = requestAnimationFrame(tick);
      }
    };
    playRafId = requestAnimationFrame(tick);

    src.onended = () => {
      if (activeSource === src) {
        stopAudioOnly();
      }
    };
    src.start();
  });
}

async function synthesizeAndOptionallyPlay(clip: Clip, autoPlay: boolean): Promise<void> {
  speakerResynthPending = false;
  renderAbort?.abort();
  const controller = new AbortController();
  renderAbort = controller;
  const { signal } = controller;
  isRendering.value = true;
  errorText.value = '';
  statusText.value = synthMode.value === 'physical' ? '正在执行 VTL 2.4 物理声道合成…' : '正在运行 Core 2.2 M33 神经合成…';

  try {
    const buffer = await wb.synthesizeRange({
      annotation: true,
      phrase: clip,
      speaker: activeSpeaker.value,
      mode: synthMode.value,
      returnControlTrack: true,
      ipaPoseSource: textPoseSource.value,
      cacheWaveform: false,
      signal,
    });
    if (signal.aborted) return;
    if (!buffer) {
      errorText.value = '合成未返回音频，请检查音标拼写或本地引擎连接状态。';
      statusText.value = '合成失败';
      return;
    }
    renderedBuffer.value = buffer;
    const info = wb.synthesisInfo(buffer);
    tractFrames.value = info?.tractFrames ?? [];
    if (tractFrames.value.length > 0) {
      const mid = tractFrames.value[Math.floor(tractFrames.value.length * 0.45)];
      if (mid) animatedParams.value = tractArray19ToRecord(mid.params);
    }
    statusText.value = `${info?.sourceBadge ?? (synthMode.value === 'physical' ? 'VTL 2.4 物理' : 'Tract2Vox-Lite')} · ${buffer.duration.toFixed(2)} s`;
    if (autoPlay && props.active) playBufferWithTractSync(buffer);
  } catch (err) {
    if (!signal.aborted) {
      errorText.value = err instanceof Error ? err.message : '音标合成出错，请重试。';
      statusText.value = '合成中断';
    }
  } finally {
    if (renderAbort === controller) {
      isRendering.value = false;
      renderAbort = null;
    }
  }
}

async function loadTargetIpa(rawIpa: string, label: string, autoPlay = true): Promise<void> {
  speakerResynthPending = false;
  const clean = stripBracketsAndNormalizeIpa(rawIpa);
  if (!clean) {
    errorText.value = '音标内容为空，请输入或选中有效的国际音标。';
    return;
  }
  ipaInput.value = clean;
  titleLabel.value = label || `[${clean}]`;
  errorText.value = '';
  prosodyUndoStack.value = [];
  prosodyRedoStack.value = [];
  stopAllWork();

  if (!canSynthesizeQuickIpa(clean)) {
    errorText.value = `暂不支持直接合成 [${clean}]，请检查字符是否为合法 IPA / extIPA 记音。`;
    return;
  }

  isRendering.value = true;
  statusText.value = '正在预测音素时长与 F0 韵律…';
  const controller = new AbortController();
  renderAbort = controller;
  const { signal } = controller;

  try {
    await Promise.all([preloadPtbIpaPresets(activeSpeaker.value), loadDefaultIpaPoses()]);
    signal.throwIfAborted();
    const previewPhones = splitIpaToPhonemes(normalizeSourceIpa(stripVoqsTagsForPreview(clean)));
    const preferredPhone = previewPhones.find((p) => phoneTraits(p).vowel || phoneTraits(p).syllabic) ?? previewPhones[0];
    if (preferredPhone) {
      const pose = resolvePtbIpaPose(preferredPhone, activeSpeaker.value);
      if (!pose.isFallback) animatedParams.value = { ...pose.params };
    }

    const synthIpa = formatSourceIpaForSynthesis(clean);
    const clip = await buildSourcePronunciationWithProsody(
      synthIpa,
      activeSpeaker.value,
      wb.activeVoiceId.value,
      activeVoiceRefF0.value,
      1,
      {
        useNeuralProsody: textProsodyEnabled.value,
        poseSource: textPoseSource.value,
        signal,
      },
    );
    signal.throwIfAborted();
    baselineClip.value = cloneExploreClip(clip);
    editedClip.value = cloneExploreClip(clip);
    await synthesizeAndOptionallyPlay(editedClip.value, autoPlay);
  } catch (err) {
    if (!signal.aborted) {
      isRendering.value = false;
      errorText.value = err instanceof Error ? err.message : '加载音标韵律失败。';
    }
  }
}

watch(
  () => props.target?.seq,
  (seq) => {
    if (seq && props.active && props.target) {
      lastLoadedSeq = seq;
      void loadTargetIpa(props.target.ipa, props.target.label ?? '', props.target.autoPlay !== false);
    }
  },
);

watch(
  () => props.active,
  (isActive) => {
    if (!isActive) {
      stopAllWork();
      if (enable3d.value) enable3d.value = false;
    } else if (props.target && props.target.seq !== lastLoadedSeq) {
      lastLoadedSeq = props.target.seq;
      void loadTargetIpa(props.target.ipa, props.target.label ?? '', props.target.autoPlay !== false);
    } else if (speakerResynthPending && editedClip.value && synthMode.value === 'neural') {
      speakerResynthPending = false;
      void synthesizeAndOptionallyPlay(editedClip.value, false);
    }
  },
);

watch([effectiveSpeakerBaseF0Hz, speakerReferenceRevision], () => {
  if (!editedClip.value || synthMode.value !== 'neural') return;
  if (props.active) {
    speakerResynthPending = false;
    void synthesizeAndOptionallyPlay(editedClip.value, false);
  } else {
    renderedBuffer.value = null;
    speakerResynthPending = true;
  }
});

function pushProsodyUndoSnapshot(snapshot: Clip | null): void {
  if (!snapshot) return;
  const next = [...prosodyUndoStack.value, cloneExploreClip(snapshot)];
  if (next.length > 40) next.shift();
  prosodyUndoStack.value = next;
  prosodyRedoStack.value = [];
}

function scheduleDebouncedSynth(): void {
  if (prosodyDebounceTimer !== null) window.clearTimeout(prosodyDebounceTimer);
  prosodyDebounceTimer = window.setTimeout(() => {
    prosodyDebounceTimer = null;
    if (props.active && editedClip.value) {
      void synthesizeAndOptionallyPlay(editedClip.value, true);
    }
  }, 260);
}

function onBeginProsodyUndo(): void {
  pushProsodyUndoSnapshot(editedClip.value);
}

function onProsodyClipUpdate(nextClip: Clip, options?: { skipUndo?: boolean }): void {
  if (!options?.skipUndo) {
    pushProsodyUndoSnapshot(editedClip.value);
  }
  editedClip.value = nextClip;
  scheduleDebouncedSynth();
}

function onResetProsody(): void {
  if (!baselineClip.value) return;
  pushProsodyUndoSnapshot(editedClip.value);
  editedClip.value = cloneExploreClip(baselineClip.value);
  void synthesizeAndOptionallyPlay(editedClip.value, true);
}

function undoProsodyEdit(): boolean {
  if (!prosodyUndoStack.value.length || !editedClip.value) return false;
  const prev = prosodyUndoStack.value[prosodyUndoStack.value.length - 1];
  prosodyUndoStack.value = prosodyUndoStack.value.slice(0, -1);
  prosodyRedoStack.value = [...prosodyRedoStack.value, cloneExploreClip(editedClip.value)];
  editedClip.value = prev;
  scheduleDebouncedSynth();
  return true;
}

function redoProsodyEdit(): boolean {
  if (!prosodyRedoStack.value.length || !editedClip.value) return false;
  const next = prosodyRedoStack.value[prosodyRedoStack.value.length - 1];
  prosodyRedoStack.value = prosodyRedoStack.value.slice(0, -1);
  prosodyUndoStack.value = [...prosodyUndoStack.value, cloneExploreClip(editedClip.value)];
  editedClip.value = next;
  scheduleDebouncedSynth();
  return true;
}

function togglePlayback(): void {
  if (isPlaying.value) {
    stopAudioOnly();
    return;
  }
  if (renderedBuffer.value) {
    playBufferWithTractSync(renderedBuffer.value);
  } else if (editedClip.value) {
    void synthesizeAndOptionallyPlay(editedClip.value, true);
  }
}

function switchSynthMode(mode: VoiceRenderMode): void {
  if (synthMode.value === mode) return;
  synthMode.value = mode;
  if (editedClip.value) {
    void synthesizeAndOptionallyPlay(editedClip.value, true);
  }
}

function sendToWorkspace(target: AudioDestination): void {
  if (!renderedBuffer.value || !editedClip.value || isRendering.value) return;
  const ipa = ipaInput.value.trim();
  const label = titleLabel.value || `[${ipa}]`;
  const file = audioBufferFile(renderedBuffer.value, `${label.replace(/[^\p{L}\p{N}_-]+/gu, '_')}.wav`);
  const anchors = Object.values(editedClip.value.annotation_controls?.phonation_anchors ?? {});
  const durationSmp = Math.round(renderedBuffer.value.duration * SAMPLE_RATE_HZ);
  const needsTextGrid = target === 'mixer' || target === 'mixerA' || target === 'mixerB' || target === 'm27Align';
  const textGrid = needsTextGrid ? buildClipTextGridForHandoff(editedClip.value, durationSmp) : undefined;
  const m27RowsPa = wb.synthesisInfo(renderedBuffer.value)?.m27RowsPa;
  sendWorkspaceAudio(target, {
    file,
    renderedAudio: renderedBuffer.value,
    clip: editedClip.value,
    f0Pins: editedClip.value.annotation_controls?.f0_pins,
    phonationAnchors: anchors.length ? anchors : undefined,
    textGrid,
    alignmentText: `[${ipa}]`,
    label,
    frames: tractFrames.value,
    m27RowsPa,
    sourceKind: 'ipa-synth',
    hideSubtitlesByDefault: target === 'studio' ? true : undefined,
    speechMeta: target === 'studio' ? { title: '国际音标', subtitle: '国际音标 · IPA' } : undefined,
  });
}

function sendToSpeechSynthesis(): void {
  sendToWorkspace('annotation');
}

function onSendToOther(destId: string): void {
  sendToWorkspace(destId as AudioDestination);
}

function sendToCardStudio(): void {
  if (!renderedBuffer.value) return;
  const ipa = ipaInput.value.trim();
  cardSession.exploreMode.value = 'single';
  cardSession.exploreWordLabel.value = titleLabel.value || `[${ipa}]`;
  cardSession.exploreIpaLabel.value = `[${ipa}]`;
  cardSession.exploreSourceAudio.value = renderedBuffer.value;
  cardSession.exploreUsesSourcePose.value = true;
  cardSession.openCardStudio('explore');
}

function pinToCompare(side: 'A' | 'B'): void {
  if (!renderedBuffer.value || !editedClip.value) return;
  emit('pin-ab', {
    side,
    ipa: ipaInput.value.trim(),
    label: titleLabel.value || `[${ipaInput.value.trim()}]`,
    buffer: renderedBuffer.value,
    clip: editedClip.value,
  });
}

function isEditableEventTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  return ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName) || target.isContentEditable;
}

function onExplorePlayShortcut(): void {
  if (!props.active || !editedClip.value) return;
  togglePlayback();
}

function onPanelGlobalKeydown(e: KeyboardEvent): void {
  if (!props.active || !editedClip.value) return;
  if (isEditableEventTarget(e.target)) return;
  if (document.querySelector('.export-modal-mask, dialog[open]')) return;

  const mod = (e.ctrlKey || e.metaKey) && !e.altKey;
  const key = e.key.toLowerCase();

  if (mod && key === 'z' && !e.shiftKey) {
    if (undoProsodyEdit()) {
      e.preventDefault();
      e.stopPropagation();
    }
    return;
  }
  if (mod && ((key === 'z' && e.shiftKey) || key === 'y')) {
    if (redoProsodyEdit()) {
      e.preventDefault();
      e.stopPropagation();
    }
    return;
  }
  if (!mod && !e.altKey && e.key === 'Escape' && isPlaying.value) {
    e.preventDefault();
    stopAudioOnly();
  }
}

if (typeof window !== 'undefined') {
  window.addEventListener('vocalcut:explore-play', onExplorePlayShortcut);
  window.addEventListener('keydown', onPanelGlobalKeydown, true);
}

onBeforeUnmount(() => {
  if (typeof window !== 'undefined') {
    window.removeEventListener('vocalcut:explore-play', onExplorePlayShortcut);
    window.removeEventListener('keydown', onPanelGlobalKeydown, true);
  }
  stopAllWork();
  void audioCtx?.close();
  audioCtx = null;
});
</script>

<template>
  <aside class="panel eap-shell" data-tour="explore-audition" aria-label="声道试听与音素韵律面板">
    <div class="p-head eap-head">
      <div class="eap-head-title">
        <IconSvg name="volume" :size="15" />
        <strong>声道与韵律</strong>
        <span v-if="ipaInput" class="tree-tag ipa">[{{ ipaInput }}]</span>
      </div>

      <div class="eap-head-tools">
        <div class="seg control-seg" role="group" aria-label="合成引擎">
          <button type="button" :class="{ active: synthMode === 'neural' }" @click="switchSynthMode('neural')">
            神经
          </button>
          <button type="button" :class="{ active: synthMode === 'physical' }" @click="switchSynthMode('physical')">
            物理
          </button>
        </div>
        <button
          type="button"
          class="btn xs"
          :class="{ active: enable3d }"
          title="按需开启或关闭三维头颈模型（默认 2D 矢状图极速零开销）"
          @click="enable3d = !enable3d"
        >
          {{ enable3d ? '3D' : '2D' }}
        </button>
        <button
          type="button"
          class="btn xs icon-only"
          aria-label="收起右侧声道面板"
          title="收起右侧声道面板（点左侧任意音标可自动重新展开）"
          @click="emit('collapse')"
        >
          <IconSvg name="sidebar-right" :size="14" />
        </button>
      </div>
    </div>

    <div class="eap-ipa-bar">
      <div class="eap-ipa-edit">
        <input
          v-model="ipaInput"
          class="inp ipa eap-ipa-inp"
          type="text"
          placeholder="输入或点选左侧音标…"
          aria-label="修改试听音标"
          @keydown.enter.prevent="loadTargetIpa(ipaInput, titleLabel, true)"
        >
        <button
          type="button"
          class="btn xs primary"
          :disabled="isRendering || !ipaInput.trim()"
          @click="loadTargetIpa(ipaInput, titleLabel, true)"
        >
          试听
        </button>
      </div>
      <span class="eap-status muted">{{ statusText }}</span>
    </div>

    <div class="eap-body">
      <div class="eap-tract-box">
        <VocalTractViewport
          :params="animatedParams"
          :playing="isPlaying"
          :pause-updates="!active"
          :sagittal-only="!enable3d"
          :allow-view-toggle="enable3d"
          :view-mode="enable3d ? 'model' : 'sagittal'"
          :dock-hud="false"
          :compact="true"
          :interactive="false"
        />
      </div>

      <div class="eap-play-row">
        <button type="button" class="btn xs primary" :disabled="isRendering || !editedClip" @click="togglePlayback">
          <IconSvg :name="isPlaying ? 'pause' : 'play'" :size="12" />
          <span>{{ isPlaying ? '停止' : '试听合成' }}</span>
        </button>
        <div class="eap-gain-slider">
          <CompactSlider
            v-model="playbackGainRate"
            label="音量"
            :min="30"
            :max="140"
            :step="5"
            unit="%"
          />
        </div>
      </div>

      <div v-if="errorText" class="eap-alert" role="alert">
        <IconSvg name="alert" :size="14" />
        <span>{{ errorText }}</span>
      </div>

      <ExploreProsodyEditor
        v-if="editedClip"
        class="eap-prosody-fill"
        :clip="editedClip"
        :playhead-smp="playheadSmp"
        :physical-mode="synthMode === 'physical'"
        :synth-mode="synthMode"
        :speech-register-ratio="speechRegisterRatio"
        :can-reset="Boolean(baselineClip)"
        :disabled="isRendering"
        :fallback-f0-hz="activeVoiceRefF0"
        @begin-undo="onBeginProsodyUndo"
        @update:clip="onProsodyClipUpdate"
        @reset="onResetProsody"
      />

      <div v-else-if="!isRendering" class="eap-empty-card">
        <strong>等待选择音标（静息待机）</strong>
        <ol class="eap-empty-steps">
          <li>点击左侧文章中任意带框 [IPA] 或表格「音标列」按钮即可同步播放声道动画；</li>
          <li>用鼠标拖选未加括号的裸音标，点悬浮栏「转为音标按钮并试听」；</li>
          <li>试听后可在此拖动音素时长并直接手绘 F0 曲线，一键送入语音合成。</li>
        </ol>
        <button
          v-if="suggestedIpa"
          type="button"
          class="btn sm primary eap-starter-act"
          @click="loadTargetIpa(suggestedIpa.ipa, suggestedIpa.label, true)"
        >
          <IconSvg name="play" :size="12" />
          <span class="ipa">试听当前文档首个音标 [{{ suggestedIpa.ipa }}]</span>
        </button>
      </div>
    </div>

    <footer class="eap-foot">
      <div class="eap-foot-actions">
        <button type="button" class="btn xs" :disabled="!renderedBuffer || !editedClip" @click="pinToCompare('A')">
          对比音 A
        </button>
        <button type="button" class="btn xs" :disabled="!renderedBuffer || !editedClip" @click="pinToCompare('B')">
          对比音 B
        </button>
        <button type="button" class="btn xs" :disabled="!renderedBuffer" @click="sendToCardStudio">
          <IconSvg name="card" :size="12" />
          <span>发音卡</span>
        </button>
        <SendAudioMenu
          :items="sendMenuItems"
          label="发送至…"
          size="xs"
          align="right"
          :disabled="!renderedBuffer || !editedClip || isRendering"
          @select="onSendToOther"
        />
        <button
          type="button"
          class="btn sm primary eap-send-main"
          :disabled="!renderedBuffer || !editedClip || isRendering"
          @click="sendToSpeechSynthesis"
        >
          <IconSvg name="send" :size="13" />
          <span>发送到语音合成</span>
        </button>
      </div>
    </footer>
  </aside>
</template>

<style scoped>
.eap-shell {
  width: 100%;
  height: 100%;
  min-width: 0;
  min-height: 0;
  display: flex;
  flex-direction: column;
  overflow: hidden;
}

.eap-head {
  height: auto;
  min-height: 40px;
  padding: 6px 10px;
  gap: 8px;
  flex-wrap: wrap;
}

.eap-head-title {
  display: flex;
  align-items: center;
  gap: 6px;
  min-width: 0;
  flex: 1 1 auto;
}

.eap-head-tools {
  display: flex;
  align-items: center;
  gap: 6px;
  flex-wrap: wrap;
}

.eap-ipa-bar {
  display: flex;
  flex-direction: column;
  gap: 4px;
  padding: 6px 10px;
  background: var(--ctrl-bg);
  border-bottom: 1px solid var(--panel-border);
  flex: none;
}

.eap-ipa-edit {
  display: flex;
  align-items: center;
  gap: 6px;
  width: 100%;
}

.eap-ipa-inp {
  flex: 1 1 auto;
  min-width: 0;
  min-height: 26px;
  padding: 2px 8px;
  font-size: 13px;
}

.eap-status {
  font-size: 11px;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.eap-body {
  display: flex;
  flex-direction: column;
  gap: 8px;
  padding: 10px;
  overflow-y: auto;
  overflow-x: hidden;
  flex: 1;
  min-height: 0;
}

.eap-tract-box {
  flex: 1.15 1 200px;
  min-height: 185px;
  border-radius: var(--r-ctrl);
  border: var(--border-w) solid var(--panel-border);
  overflow: hidden;
  background: var(--bg);
}

.eap-prosody-fill {
  flex: 1 1 225px;
  min-height: 205px;
}

.eap-play-row {
  display: flex;
  align-items: center;
  gap: 6px;
  flex-wrap: wrap;
  flex: none;
}

.eap-gain-slider {
  flex: 1 1 120px;
  min-width: 110px;
}

.eap-alert {
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 7px 10px;
  border-radius: var(--r-ctrl);
  border: 1px solid var(--danger);
  background: color-mix(in srgb, var(--danger) 10%, var(--panel));
  color: var(--danger);
  font-size: 12px;
  flex: none;
}

.eap-empty-card {
  flex: 1 1 200px;
  padding: 14px 12px;
  border-radius: var(--r-ctrl);
  border: 1px dashed var(--panel-border);
  background: color-mix(in srgb, var(--ctrl-bg) 55%, var(--panel));
  display: flex;
  flex-direction: column;
  justify-content: center;
  gap: 8px;
  font-size: 12px;
  line-height: 1.55;
}

.eap-empty-steps {
  margin: 0;
  padding-left: 18px;
  color: var(--muted);
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.eap-starter-act {
  align-self: flex-start;
  max-width: 100%;
  overflow: hidden;
  text-overflow: ellipsis;
}

.eap-foot {
  flex: none;
  padding: 8px 10px;
  border-top: 1px solid var(--panel-border);
  background: var(--ctrl-bg);
}

.eap-foot-actions {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 6px;
  flex-wrap: wrap;
}

.eap-send-main {
  margin-left: auto;
}
</style>
