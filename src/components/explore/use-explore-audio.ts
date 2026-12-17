import { computed, ref, shallowRef, watch, type ComputedRef, type Ref } from 'vue';
import { PHONATION_M27_ANCHORS, SAMPLE_RATE_HZ, type Clip } from '@vocalcut/core';
import { t } from '@/i18n';
import { publicAssetUrl } from '@/utils/asset-url';
import {
  VTL_PARAM_META,
  cloneTractExtras,
  tractArray19ToRecord,
  useWorkbenchStore,
  type GlottisM27Params,
  type TractParamName,
  type TractPoseExtras,
} from '@/stores/workbench';
import {
  VtlLiveStreamPlayer,
  renderHeldVoice,
  stabilizedLoop,
  supportsTract2Vox,
  tract2VoxControls,
} from './held-voice';
import { browserModelStatusSummary, trackForegroundModelAction } from '@/data/browser-model-activity';
import type { ExploreCase, ExplorePose } from './cases';
import { buildSourcePronunciationWithProsody, formatSourceIpaForSynthesis } from './source-pronunciation';
import { normalizeSourceIpa } from './explore-content';
import { preloadPtbIpaPresets, resolvePtbIpaPose } from '@/data/ptb-ipa-presets';
import { loadDefaultIpaPoses } from '@/data/ipa-pose-sets';
import { textPoseSource } from '@/data/ipa-pose-source';
import { phoneTraits } from '@/data/ipa-segments';
import { splitIpaToPhonemes } from '@/components/research/research-utils';
import { canSynthesizeQuickIpa } from '@/components/research/quick-ipa';
import { localModelsRevision } from '@/data/local-models';
import { effectiveSpeakerBaseF0Hz, speakerReferenceRevision } from '@/data/synthesis-speaker';
import { createVoicePlaybackBus, voicePlaybackGain } from '@/data/voice-playback-gain';
import {
  applyPeakAudioGain,
  synthesisGainMode,
  voiceRenderLabels,
  voiceRenderMode,
} from '@/data/voice-renderer';
import { textProsodyEnabled } from '@/data/prosody-model';
import { voqsProfile } from '@/data/voqs-library';
import { loadReferenceGeometry, referenceFrame } from '@/data/reference-geometry';
import { trackFrameAt } from '@/components/research/annotation-edit';
import * as session from '@/components/phonetic-card/session';

export type ExploreSide = 'A' | 'B';
export type SourceSoundState = { ipa: string; phones: string[]; preview?: string };

export interface ExploreAudioDeps {
  wb: ReturnType<typeof useWorkbenchStore>;
  activeCase: ComputedRef<ExploreCase>;
  showPhonationDemo: ComputedRef<boolean>;
  referenceSamples: ComputedRef<{ a: string; b: string }>;
  sourceSound: Ref<SourceSoundState | null>;
  contrastIpa: Ref<string>;
  morphPct?: Ref<number>;
  poseEditedA?: Ref<boolean>;
  poseEditedB?: Ref<boolean>;
  sourceDurationScale: Ref<number>;
  overlayListenSide: Ref<ExploreSide>;
  poseA: Ref<Record<TractParamName, number>>;
  poseB: Ref<Record<TractParamName, number>>;
  extrasA: Ref<TractPoseExtras>;
  extrasB: Ref<TractPoseExtras>;
  applyMorph: (pct: number) => void;
  syncCompareStatesToStore: () => Promise<void>;
  extractGlottisFromExplorePose: (ep: ExplorePose) => GlottisM27Params;
}

export function useExploreAudio(deps: ExploreAudioDeps) {
  const {
    wb,
    activeCase,
    showPhonationDemo,
    referenceSamples,
    sourceSound,
    contrastIpa,
    morphPct = ref(0),
    poseEditedA = ref(false),
    poseEditedB = ref(false),
    sourceDurationScale,
    overlayListenSide,
    poseA,
    poseB,
    extrasA,
    extrasB,
    applyMorph,
    syncCompareStatesToStore,
    extractGlottisFromExplorePose,
  } = deps;

  const phonation = ref<'once' | 'loop' | null>(null);
  const voicePreference = voiceRenderMode;
  const voiceReadout = ref('');
  const neuralStatus = ref<'idle' | 'warming' | 'ready' | 'unavailable'>('idle');
  const animatedSide = ref<ExploreSide>('A');
  const animatedPose = shallowRef<ReturnType<typeof tractArray19ToRecord> | null>(null);

  const sourceAudioScale = ref(1);
  const contrastAudioScale = ref(1);
  const sourceAudioCacheKey = ref('');
  const contrastAudioCacheKey = ref('');
  const prewarmBufferCache = new Map<string, AudioBuffer>();

  function buildSourceCacheKey(ipa: string, durationScale: number, speaker: string): string {
    return JSON.stringify([
      ipa,
      durationScale,
      speaker,
      textPoseSource.value,
      textProsodyEnabled.value,
      synthesisGainMode.value,
      speakerReferenceRevision.value,
      localModelsRevision.value,
    ]);
  }

  let loopAudio: AudioContext | null = null;
  let liveVoice: { source: AudioBufferSourceNode; gain: GainNode } | null = null;
  let vtlLiveStream: VtlLiveStreamPlayer | null = null;
  let noteRequest: AbortController | null = null;
  let sourceAudioRequest: AbortController | null = null;
  let warmVoiceRequest: AbortController | null = null;
  let loopUpdateTimer: number | null = null;
  let compareAuditionTimer: number | null = null;
  let lastLoopKey = '';
  let soundSequence = 0;
  let waitingForAuditionPrepare = false;
  let disposed = false;

  const fixedControls = computed(() => ({
    values: tract2VoxControls(
      wb.currentTractParams.value,
      voicePreference.value === 'neural' && !showPhonationDemo.value
        ? { ...wb.currentGlottisParams.value, f0_hz: effectiveSpeakerBaseF0Hz.value }
        : wb.currentGlottisParams.value,
    ),
    compatible: supportsTract2Vox(
      wb.project.value.voices[wb.activeVoiceId.value]?.speaker ?? 'JD2',
      wb.currentTractExtras.value,
    ),
    device: voicePreference.value,
    speaker: wb.project.value.voices[wb.activeVoiceId.value]?.speaker,
    speakerRev: speakerReferenceRevision.value,
    extras: wb.currentTractExtras.value,
    root: [wb.currentTractParams.value.TRX, wb.currentTractParams.value.TRY],
  }));
  const controlSignature = computed(() => JSON.stringify(fixedControls.value));

  function stopPhonation(): void {
    animatedPose.value = null;
    soundSequence++;
    sourceAudioRequest?.abort();
    sourceAudioRequest = null;
    phonation.value = null;
    waitingForAuditionPrepare = false;
    voiceReadout.value = '';
    noteRequest?.abort();
    noteRequest = null;
    lastLoopKey = '';
    if (vtlLiveStream) {
      vtlLiveStream.stop();
      vtlLiveStream = null;
    }
    if (loopUpdateTimer !== null) {
      window.clearTimeout(loopUpdateTimer);
      loopUpdateTimer = null;
    }
    if (compareAuditionTimer !== null) {
      window.clearTimeout(compareAuditionTimer);
      compareAuditionTimer = null;
    }
    if (liveVoice && loopAudio) {
      const prev = liveVoice;
      liveVoice = null;
      const now = loopAudio.currentTime;
      try {
        prev.gain.gain.cancelScheduledValues(now);
        prev.gain.gain.setTargetAtTime(0, now, 0.012);
        prev.source.stop(now + 0.055);
      } catch {
        try {
          prev.source.stop();
        } catch {
          // ignore
        }
      }
    } else if (liveVoice) {
      try {
        liveVoice.source.stop();
      } catch {
        // ignore
      }
      liveVoice = null;
    }
    wb.stopPlayback();
  }

  function animateSourceAudio(
    buffer: AudioBuffer,
    audio: AudioContext,
    node: AudioBufferSourceNode,
    side: ExploreSide,
  ): void {
    animatedSide.value = side;
    const frames = wb.synthesisInfo(buffer)?.tractFrames;
    if (!frames?.length) return;
    const start = audio.currentTime;
    let previous = -1;
    const animate = () => {
      if (liveVoice?.source !== node) return;
      const frame = trackFrameAt(frames, Math.min(1, (audio.currentTime - start) / node.buffer!.duration));
      if (frame && previous !== frame.u) {
        previous = frame.u;
        animatedPose.value = tractArray19ToRecord(frame.params);
      }
      requestAnimationFrame(animate);
    };
    requestAnimationFrame(animate);
  }

  function playCachedBuffer(
    buffer: AudioBuffer,
    side: ExploreSide,
    readout?: string,
  ): Promise<boolean> {
    stopPhonation();
    const audio = (loopAudio ??= new AudioContext());
    const seq = soundSequence;
    return audio.resume().then(() => {
      if (seq !== soundSequence || disposed || audio.state === 'closed') return false;
      return new Promise<boolean>((resolve) => {
        const node = audio.createBufferSource();
        const gain = audio.createGain();
        let voiceBus: ReturnType<typeof createVoicePlaybackBus> | null = null;
        node.buffer = buffer;
        if (synthesisGainMode.value === 'peak') {
          voiceBus = createVoicePlaybackBus(audio);
          voiceBus.input.gain.value = voicePlaybackGain(buffer);
          node.connect(gain).connect(voiceBus.input);
        } else {
          node.connect(gain).connect(audio.destination);
        }
        liveVoice = { source: node, gain };
        phonation.value = 'once';
        if (readout) voiceReadout.value = readout;
        animateSourceAudio(buffer, audio, node, side);
        node.onended = () => {
          gain.disconnect();
          node.disconnect();
          voiceBus?.dispose();
          const completedNaturally = liveVoice?.source === node && seq === soundSequence;
          if (liveVoice?.source === node) {
            liveVoice = null;
            animatedPose.value = null;
            phonation.value = null;
          }
          resolve(completedNaturally);
        };
        node.start();
      });
    });
  }

  watch(
    () => browserModelStatusSummary.value.active,
    (busy) => {
      if (busy && phonation.value === 'once' && waitingForAuditionPrepare) {
        voiceReadout.value = t('explore.audio.modelDownloadingWait');
      }
    },
  );

  async function auditionSource(
    sound: SourceSoundState,
    updatePose = false,
    side: ExploreSide | 'preview' = 'A',
    autoPlay = true,
    preRendered?: { buffer?: AudioBuffer; clip?: Clip },
  ): Promise<boolean> {
    return await trackForegroundModelAction(t('explore.audio.trackAuditionAction', { ipa: sound.ipa }), () =>
      runAuditionSource(sound, updatePose, side, autoPlay, preRendered),
    );
  }

  async function runAuditionSource(
    sound: SourceSoundState,
    updatePose = false,
    side: ExploreSide | 'preview' = 'A',
    autoPlay = true,
    preRendered?: { buffer?: AudioBuffer; clip?: Clip },
  ): Promise<boolean> {
    const voiceId = wb.activeVoiceId.value;
    const speaker = wb.project.value.voices[voiceId]?.speaker ?? 'JD2';
    const durationScale = sourceDurationScale.value;
    const expectedKey = buildSourceCacheKey(sound.ipa, durationScale, speaker);
    if (
      !preRendered?.buffer &&
      side === 'A' &&
      !updatePose &&
      session.exploreSourceAudio.value &&
      sourceAudioCacheKey.value === expectedKey &&
      sourceSound.value?.ipa === sound.ipa
    ) {
      if (!autoPlay) return true;
      return await playCachedBuffer(
        session.exploreSourceAudio.value,
        'A',
        voiceRenderLabels.neural,
      );
    }

    stopPhonation();
    const controller = new AbortController();
    sourceAudioRequest = controller;
    const { signal } = controller;
    const seq = soundSequence;
    phonation.value = 'once';
    waitingForAuditionPrepare = true;
    voiceReadout.value = t('explore.audio.preparingAudition');
    const voiceRefF0 = wb.project.value.voices[voiceId]?.f0_ref_hz ?? 165;

    try {
      const audio = (loopAudio ??= new AudioContext());
      await audio.resume();
      signal.throwIfAborted();
      if (disposed || audio.state === 'closed') return false;
      const posesReady = Promise.all([preloadPtbIpaPresets(speaker), loadDefaultIpaPoses()]);
      let previewPose: ReturnType<typeof resolvePtbIpaPose> | undefined;
      if (updatePose) {
        await posesReady;
        signal.throwIfAborted();
        const ordered = [
          ...sound.phones.filter((p) => phoneTraits(p).vowel || phoneTraits(p).syllabic),
          ...sound.phones,
        ];
        const preview = ordered.find((p) => !resolvePtbIpaPose(p, speaker).isFallback);
        if (preview) previewPose = resolvePtbIpaPose(preview, speaker);
        if (previewPose && side === 'A') {
          sourceSound.value = { ...sound, preview };
          poseA.value = { ...previewPose.params };
          extrasA.value = cloneTractExtras(previewPose.extras);
          applyMorph(0);
          void syncCompareStatesToStore();
        }
      }

      let buffer: AudioBuffer | undefined = preRendered?.buffer;
      if (!buffer) {
        if (!canSynthesizeQuickIpa(sound.ipa)) throw new Error(t('explore.audio.noSynthConfig', { ipa: sound.ipa }));
        await posesReady;
        signal.throwIfAborted();
        const synthIpa = formatSourceIpaForSynthesis(sound.ipa);
        const phrase =
          preRendered?.clip ??
          (await buildSourcePronunciationWithProsody(synthIpa, speaker, voiceId, voiceRefF0, durationScale, {
            useNeuralProsody: textProsodyEnabled.value,
            poseSource: textPoseSource.value,
            signal,
          }));
        signal.throwIfAborted();

        buffer =
          (await wb.synthesizeRange({
            annotation: true,
            phrase,
            speaker,
            returnControlTrack: true,
            mode: 'neural',
            ipaPoseSource: textPoseSource.value,
            cacheWaveform: false,
            signal,
          })) ?? undefined;
        signal.throwIfAborted();
      }
      if (!buffer) throw new Error(t('explore.audio.noAudioGenerated', { ipa: sound.ipa }));

      const clip = buffer;
      waitingForAuditionPrepare = false;

      if (side === 'B') {
        contrastIpa.value = sound.ipa;
        session.exploreContrastAudio.value = clip;
        contrastAudioScale.value = durationScale;
        contrastAudioCacheKey.value = expectedKey;
        session.exploreCompareIpaB.value = '[' + sound.ipa + ']';
        session.exploreCompareLabelB.value = t('explore.audio.sideBShort');
        if (previewPose) {
          poseB.value = { ...previewPose.params };
          extrasB.value = cloneTractExtras(previewPose.extras);
        }
        session.exploreMode.value = 'compare';
        overlayListenSide.value = 'B';
        applyMorph(autoPlay ? 100 : 0);
        void syncCompareStatesToStore();
      } else if (side === 'A') {
        session.exploreSourceAudio.value = clip;
        sourceAudioScale.value = durationScale;
        sourceAudioCacheKey.value = expectedKey;
      }

      if (!autoPlay) {
        phonation.value = null;
        voiceReadout.value = voiceRenderLabels.neural;
        return true;
      }

      const node = audio.createBufferSource();
      const gain = audio.createGain();
      let voiceBus: ReturnType<typeof createVoicePlaybackBus> | null = null;
      node.buffer = buffer;
      animateSourceAudio(buffer, audio, node, side === 'B' ? 'B' : 'A');
      if (synthesisGainMode.value === 'peak') {
        voiceBus = createVoicePlaybackBus(audio);
        voiceBus.input.gain.value = voicePlaybackGain(buffer);
        node.connect(gain).connect(voiceBus.input);
      } else {
        node.connect(gain).connect(audio.destination);
      }
      liveVoice = { source: node, gain };
      voiceReadout.value = voiceRenderLabels.neural;

      return await new Promise<boolean>((resolve) => {
        node.onended = () => {
          const completedNaturally = liveVoice?.source === node && seq === soundSequence;
          if (liveVoice?.source === node) animatedPose.value = null;
          node.disconnect();
          gain.disconnect();
          voiceBus?.dispose();
          if (liveVoice?.source === node) {
            liveVoice = null;
            phonation.value = null;
          }
          resolve(completedNaturally);
        };
        node.start();
      });
    } catch (error) {
      if (!signal.aborted) {
        phonation.value = null;
        waitingForAuditionPrepare = false;
        voiceReadout.value = error instanceof Error ? error.message : t('explore.audio.auditionFailed');
      }
      return false;
    } finally {
      waitingForAuditionPrepare = false;
      if (sourceAudioRequest === controller) sourceAudioRequest = null;
    }
  }

  async function warmDefaultVoice(): Promise<void> {
    if (
      sourceSound.value ||
      neuralStatus.value !== 'idle' ||
      voicePreference.value !== 'neural' ||
      wb.engineStatus.value !== 'python-vtl' ||
      !fixedControls.value.compatible
    ) {
      return;
    }
    const controller = new AbortController();
    warmVoiceRequest = controller;
    neuralStatus.value = 'warming';
    loopAudio ??= new AudioContext();
    try {
      await renderHeldVoice(loopAudio, fixedControls.value.values, 50, controller.signal, 55000);
      if (controller.signal.aborted) return;
      neuralStatus.value = 'ready';
      if (phonation.value === 'loop') {
        lastLoopKey = '';
        scheduleLoopUpdate();
      }
    } catch {
      if (!controller.signal.aborted) neuralStatus.value = 'unavailable';
    } finally {
      if (warmVoiceRequest === controller) warmVoiceRequest = null;
    }
  }

  function outputHeldAudio(buffer: AudioBuffer, mode: 'once' | 'loop'): Promise<boolean> {
    const context = loopAudio;
    if (!context) return Promise.resolve(false);
    const seq = soundSequence;
    const source = context.createBufferSource();
    const gain = context.createGain();
    const start = context.currentTime + 0.008;
    const prev = liveVoice;
    const f0Hz = wb.currentGlottisParams.value.f0_hz;
    if (mode === 'loop') {
      const looped = stabilizedLoop(buffer, f0Hz);
      if (synthesisGainMode.value === 'peak') applyPeakAudioGain(looped);
      source.buffer = looped;
      source.loop = true;
    } else {
      const len = Math.min(buffer.length, buffer.sampleRate);
      const oneSecond = new AudioBuffer({
        length: len,
        sampleRate: buffer.sampleRate,
        numberOfChannels: buffer.numberOfChannels,
      });
      for (let i = 0; i < buffer.numberOfChannels; i++) {
        oneSecond.copyToChannel(buffer.getChannelData(i).subarray(0, len), i);
      }
      if (synthesisGainMode.value === 'peak') applyPeakAudioGain(oneSecond);
      source.buffer = oneSecond;
    }

    const xfadeSec = prev ? 0.036 : 0.024;
    const curveSteps = 32;
    const fadeInCurve = new Float32Array(curveSteps);
    for (let i = 0; i < curveSteps; i++) {
      const u = i / (curveSteps - 1);
      fadeInCurve[i] = prev ? Math.sin(u * Math.PI * 0.5) : 0.5 - 0.5 * Math.cos(u * Math.PI);
    }
    gain.gain.setValueAtTime(0, context.currentTime);
    gain.gain.setValueCurveAtTime(fadeInCurve, start, xfadeSec);

    if (mode === 'once') {
      const dur = source.buffer.duration;
      const relStart = start + Math.max(xfadeSec + 0.02, dur - 0.03);
      gain.gain.setValueAtTime(1, relStart);
      gain.gain.linearRampToValueAtTime(0, start + dur);
    }
    source.connect(gain).connect(context.destination);
    liveVoice = { source, gain };
    if (prev) {
      const fadeOutCurve = new Float32Array(curveSteps);
      for (let i = 0; i < curveSteps; i++) {
        const u = i / (curveSteps - 1);
        fadeOutCurve[i] = Math.cos(u * Math.PI * 0.5);
      }
      prev.gain.gain.cancelScheduledValues(context.currentTime);
      prev.gain.gain.setValueCurveAtTime(fadeOutCurve, start, xfadeSec);
      prev.source.stop(start + xfadeSec + 0.015);
    }

    return new Promise<boolean>((resolve) => {
      source.onended = () => {
        const completedNaturally = liveVoice?.source === source && seq === soundSequence;
        source.disconnect();
        gain.disconnect();
        if (liveVoice?.source === source) {
          liveVoice = null;
          phonation.value = null;
        }
        resolve(completedNaturally);
      };
      source.start(start);
    });
  }

  function shouldUseVtlLiveStream(): boolean {
    if (wb.engineStatus.value !== 'python-vtl') return false;
    if (voicePreference.value === 'physical') return true;
    return !fixedControls.value.compatible || neuralStatus.value !== 'ready';
  }

  async function startVtlLiveLoopIfApplicable(seq: number): Promise<boolean> {
    if (!loopAudio || !shouldUseVtlLiveStream()) return false;
    vtlLiveStream?.stop();
    const stream = new VtlLiveStreamPlayer({
      context: loopAudio,
      getState: () => ({
        speaker: wb.project.value.voices[wb.activeVoiceId.value]?.speaker ?? 'JD2',
        params: wb.currentTractParams.value,
        extras: wb.currentTractExtras.value,
        glottis: wb.currentGlottisParams.value,
        trill: sourceSound.value?.ipa ?? null,
      }),
      onStatus: (txt) => {
        if (phonation.value === 'loop') voiceReadout.value = txt;
      },
      onFallbackRequired: () => {
        if (phonation.value === 'loop' && vtlLiveStream === stream) {
          vtlLiveStream = null;
          void renderCurrentVoice('loop');
        }
      },
    });
    vtlLiveStream = stream;
    const ok = await stream.start();
    if (!ok || seq !== soundSequence || phonation.value !== 'loop') {
      if (vtlLiveStream === stream) {
        stream.stop();
        vtlLiveStream = null;
      }
      return false;
    }
    if (liveVoice) {
      const prev = liveVoice;
      liveVoice = null;
      const now = loopAudio.currentTime;
      prev.gain.gain.cancelScheduledValues(now);
      prev.gain.gain.setTargetAtTime(0, now, 0.012);
      prev.source.stop(now + 0.05);
    }
    voiceReadout.value =
      voicePreference.value === 'physical'
        ? t('explore.audio.vtlLiveStream')
        : neuralStatus.value === 'warming'
          ? t('explore.audio.vtlLiveStreamWarming')
          : t('explore.audio.vtlLiveStream');
    return true;
  }

  function scheduleLoopUpdate(): void {
    if (phonation.value !== 'loop') return;
    if (vtlLiveStream?.isRunning) {
      if (!shouldUseVtlLiveStream()) {
        vtlLiveStream.stop();
        vtlLiveStream = null;
      } else {
        return;
      }
    } else if (shouldUseVtlLiveStream()) {
      void startVtlLiveLoopIfApplicable(soundSequence);
      return;
    }
    if (noteRequest || loopUpdateTimer !== null || controlSignature.value === lastLoopKey) return;
    loopUpdateTimer = window.setTimeout(() => {
      loopUpdateTimer = null;
      if (phonation.value === 'loop') void renderCurrentVoice('loop');
    }, 95);
  }

  async function renderCurrentVoice(mode: 'once' | 'loop'): Promise<boolean> {
    if (!loopAudio || noteRequest) return false;
    const controller = new AbortController();
    const seq = soundSequence;
    const started = performance.now();
    noteRequest = controller;
    const settings = fixedControls.value;
    const signature = controlSignature.value;
    lastLoopKey = signature;
    if (!liveVoice && !vtlLiveStream?.isRunning) voiceReadout.value = t('explore.audio.preparingVoice');
    try {
      let buffer: AudioBuffer | null = null;
      let readout = '';
      if (settings.device === 'neural' && settings.compatible && neuralStatus.value === 'ready') {
        try {
          const sound = await renderHeldVoice(
            loopAudio,
            settings.values,
            mode === 'once' ? 50 : 80,
            controller.signal,
          );
          buffer = sound.buffer;
          readout = sound.cache
            ? t('explore.audio.tract2voxCache')
            : t('explore.audio.tract2voxTiming', {
                device: sound.device.toUpperCase(),
                modelMs: sound.modelMs,
                totalMs: Math.round(performance.now() - started),
              });
        } catch {
          if (controller.signal.aborted) return false;
        }
      }
      if (!buffer) {
        const exactRef =
          !sourceSound.value && VTL_PARAM_META.every(({ key }) => wb.currentTractParams.value[key] === poseA.value[key]);
        const steadyF0 = wb.currentGlottisParams.value.f0_hz;
        buffer = await wb.synthesizeRange({
          mode: 'physical',
          tractParams: wb.currentTractParams.value,
          tractExtras: wb.currentTractExtras.value,
          glottis: wb.currentGlottisParams.value,
          durationMs: mode === 'once' ? 1000 : 1600,
          cacheWaveform: false,
          signal: controller.signal,
          ...(mode === 'loop' ? { pitchAt: () => steadyF0 } : {}),
          prewarmAudioUrl: exactRef && !showPhonationDemo.value ? publicAssetUrl('/prewarm/' + referenceSamples.value.a + '.mp3') : undefined,
        });
        readout =
          wb.engineStatus.value !== 'python-vtl' && wb.engineStatus.value !== 'wasm-vtl'
            ? t('explore.audio.prerenderedLoop')
            : settings.device === 'physical'
              ? voiceRenderLabels.physical
              : neuralStatus.value === 'warming'
                ? t('explore.audio.vtlFallbackWarming')
                : t('explore.audio.vtlFallback');
      }
      if (controller.signal.aborted || seq !== soundSequence) return false;
      if (!buffer) {
        voiceReadout.value = liveVoice ? t('explore.audio.keepPrevVoice') : t('explore.audio.noPlayableAudio');
        if (!liveVoice) phonation.value = null;
        return false;
      }
      voiceReadout.value = (mode === 'loop' && liveVoice ? t('explore.audio.smoothTransitionPrefix') : '') + readout;
      return await outputHeldAudio(buffer, mode);
    } finally {
      if (noteRequest === controller) {
        noteRequest = null;
        if (mode === 'loop') scheduleLoopUpdate();
      }
    }
  }

  async function auditionCreakyDemo(): Promise<boolean> {
    return await trackForegroundModelAction(t('explore.audio.trackCreakyAction'), () => runAuditionCreakyDemo());
  }

  async function runAuditionCreakyDemo(): Promise<boolean> {
    stopPhonation();
    const seq = soundSequence;
    const controller = new AbortController();
    noteRequest = controller;
    phonation.value = 'once';
    voiceReadout.value = t('explore.audio.synthCreakyProgress');
    const creakyGlottis: GlottisM27Params = {
      ...(voqsProfile('V̰')?.takes[0]?.glottis ?? PHONATION_M27_ANCHORS.creaky),
      f0_hz: 66,
    };
    try {
      const audio = (loopAudio ??= new AudioContext());
      await audio.resume();
      if (seq !== soundSequence || controller.signal.aborted) return false;

      let buffer: AudioBuffer | null = null;
      let readout = '';
      const voiceId = wb.activeVoiceId.value;
      const speaker = wb.project.value.voices[voiceId]?.speaker ?? 'JD2';
      const voiceRefF0 = wb.project.value.voices[voiceId]?.f0_ref_hz ?? 165;

      if (voicePreference.value === 'neural') {
        try {
          const phrase = await buildSourcePronunciationWithProsody('a̰', speaker, voiceId, voiceRefF0, 1.4, {
            useNeuralProsody: false,
            poseSource: textPoseSource.value,
            signal: controller.signal,
          });
          buffer =
            (await wb.synthesizeRange({
              annotation: true,
              phrase,
              speaker,
              mode: 'neural',
              ipaPoseSource: textPoseSource.value,
              cacheWaveform: false,
              signal: controller.signal,
            })) ?? null;
          if (buffer) readout = t('explore.audio.tract2voxCreaky');
        } catch {
          if (controller.signal.aborted) return false;
        }
      }

      if (!buffer) {
        buffer = await wb.synthesizeRange({
          mode: 'physical',
          tractParams: poseA.value,
          tractExtras: extrasA.value,
          glottis: creakyGlottis,
          durationMs: 850,
          cacheWaveform: false,
          signal: controller.signal,
        });
        readout = t('explore.audio.vtlCreaky');
      }
      if (!buffer || seq !== soundSequence || controller.signal.aborted) {
        if (seq === soundSequence) {
          phonation.value = null;
          voiceReadout.value = t('explore.audio.creakyNeedsEngine');
        }
        return false;
      }
      voiceReadout.value = readout;
      return await outputHeldAudio(buffer, 'once');
    } catch {
      if (!controller.signal.aborted && seq === soundSequence) {
        phonation.value = null;
        voiceReadout.value = t('explore.audio.creakyFailed');
      }
      return false;
    } finally {
      if (noteRequest === controller) noteRequest = null;
    }
  }

  async function playPrewarmSide(side: ExploreSide, sampleId: string, label: string): Promise<boolean> {
    stopPhonation();
    const seq = soundSequence;
    const controller = new AbortController();
    noteRequest = controller;
    phonation.value = 'once';
    voiceReadout.value = t('explore.audio.preparingDemoAudio');

    try {
      const audio = (loopAudio ??= new AudioContext());
      await audio.resume();
      if (seq !== soundSequence || controller.signal.aborted || disposed || (audio.state as AudioContextState) === 'closed') {
        return false;
      }

      const cacheKey = `${sampleId}:${audio.sampleRate}`;
      const bufferPromise = (async () => {
        const cached = prewarmBufferCache.get(cacheKey);
        if (cached) return cached;
        const resp = await fetch(publicAssetUrl(`/prewarm/${sampleId}.mp3`), { signal: controller.signal });
        if (!resp.ok) throw new Error(t('explore.audio.prewarmUnavailable', { status: resp.status }));
        const ab = await resp.arrayBuffer();
        const decoded = await audio.decodeAudioData(ab);
        if (prewarmBufferCache.size >= 8) {
          const oldest = prewarmBufferCache.keys().next().value;
          if (oldest) prewarmBufferCache.delete(oldest);
        }
        prewarmBufferCache.set(cacheKey, decoded);
        return decoded;
      })();

      const [buffer, clip] = await Promise.all([
        bufferPromise,
        loadReferenceGeometry(sampleId).catch(() => null),
      ]);

      if (seq !== soundSequence || controller.signal.aborted || disposed || (audio.state as AudioContextState) === 'closed') {
        if (seq === soundSequence) phonation.value = null;
        return false;
      }

      return await new Promise<boolean>((resolve) => {
        const node = audio.createBufferSource();
        const gain = audio.createGain();
        let voiceBus: ReturnType<typeof createVoicePlaybackBus> | null = null;
        node.buffer = buffer;
        if (synthesisGainMode.value === 'peak') {
          voiceBus = createVoicePlaybackBus(audio);
          voiceBus.input.gain.value = voicePlaybackGain(buffer);
          node.connect(gain).connect(voiceBus.input);
        } else {
          node.connect(gain).connect(audio.destination);
        }
        liveVoice = { source: node, gain };
        phonation.value = 'once';
        voiceReadout.value = label;

        if (clip?.geometry_frames.length) {
          animatedSide.value = side;
          const start = audio.currentTime;
          let lastTime = -1;
          const tick = () => {
            if (liveVoice?.source !== node || seq !== soundSequence) return;
            const elapsed = Math.max(0, audio.currentTime - start);
            const frame = referenceFrame(clip, elapsed);
            if (frame && frame.params.length >= 19 && frame.t_s !== lastTime) {
              lastTime = frame.t_s;
              animatedPose.value = tractArray19ToRecord(frame.params.slice(0, 19));
            }
            requestAnimationFrame(tick);
          };
          requestAnimationFrame(tick);
        }

        node.onended = () => {
          const completedNaturally = liveVoice?.source === node && seq === soundSequence;
          gain.disconnect();
          node.disconnect();
          voiceBus?.dispose();
          if (liveVoice?.source === node) {
            liveVoice = null;
            animatedPose.value = null;
            phonation.value = null;
          }
          resolve(completedNaturally);
        };
        node.start();
      });
    } catch {
      if (!controller.signal.aborted && seq === soundSequence) {
        phonation.value = null;
        voiceReadout.value = t('explore.audio.prewarmLoadFailed');
      }
      return false;
    } finally {
      if (noteRequest === controller) noteRequest = null;
    }
  }

  async function auditionSide(side: ExploreSide): Promise<boolean> {
    if (side === 'A' && sourceSound.value && !poseEditedA.value) {
      return await auditionSource(sourceSound.value);
    }
    if (side === 'B' && contrastIpa.value && !poseEditedB.value) {
      const voiceId = wb.activeVoiceId.value;
      const speaker = wb.project.value.voices[voiceId]?.speaker ?? 'JD2';
      const expectedBKey = buildSourceCacheKey(contrastIpa.value, sourceDurationScale.value, speaker);
      if (session.exploreContrastAudio.value && contrastAudioCacheKey.value === expectedBKey) {
        return await playCachedBuffer(
          session.exploreContrastAudio.value,
          'B',
          voiceRenderLabels.neural,
        );
      }
      const ipa = contrastIpa.value;
      return await auditionSource({ ipa, phones: splitIpaToPhonemes(normalizeSourceIpa(ipa)) }, true, 'B');
    }
    const sideEdited = side === 'A' ? poseEditedA.value : poseEditedB.value;
    const useBuiltinSwanPrewarm =
      activeCase.value.id === 'swan' &&
      !sideEdited &&
      (side === 'A' ? !sourceSound.value : !contrastIpa.value);
    if (useBuiltinSwanPrewarm) {
      overlayListenSide.value = side;
      const sampleId = side === 'A' ? referenceSamples.value.a : referenceSamples.value.b;
      const label = side === 'A' ? t('explore.sample.prewarmSideA') : t('explore.sample.prewarmSideB');
      return await playPrewarmSide(side, sampleId, label);
    }
    stopPhonation();
    const seq = soundSequence;
    const controller = new AbortController();
    noteRequest = controller;
    phonation.value = 'once';

    try {
      const audio = (loopAudio ??= new AudioContext());
      await audio.resume();
      if (seq !== soundSequence || controller.signal.aborted) return false;

      const pose = side === 'A' ? poseA.value : poseB.value;
      const extras = side === 'A' ? extrasA.value : extrasB.value;
      const rawCasePose = side === 'A' ? activeCase.value.poseA : activeCase.value.poseB;
      const glottis = showPhonationDemo.value
        ? {
            ...(side === 'A'
              ? (voqsProfile('V')?.takes[0]?.glottis ?? PHONATION_M27_ANCHORS.modal)
              : (voqsProfile('V̤')?.takes[0]?.glottis ?? PHONATION_M27_ANCHORS.breathy)),
          }
        : extractGlottisFromExplorePose(rawCasePose);
      const voiceId = wb.activeVoiceId.value;
      const speaker = wb.project.value.voices[voiceId]?.speaker ?? 'JD2';
      const voiceRefF0 = wb.project.value.voices[voiceId]?.f0_ref_hz ?? 165;
      const sideTag = showPhonationDemo.value
        ? (side === 'A' ? t('explore.audio.sideModalTag') : t('explore.audio.sideBreathyTag'))
        : t('explore.audio.sideTag', { side });

      let buffer: AudioBuffer | null = null;
      let readout = '';

      if (showPhonationDemo.value && !sideEdited && voicePreference.value === 'neural') {
        try {
          const phrase = await buildSourcePronunciationWithProsody(side === 'A' ? 'a' : 'a̤', speaker, voiceId, voiceRefF0, 1.4, {
            useNeuralProsody: false,
            poseSource: textPoseSource.value,
            signal: controller.signal,
          });
          buffer =
            (await wb.synthesizeRange({
              annotation: true,
              phrase,
              speaker,
              mode: 'neural',
              ipaPoseSource: textPoseSource.value,
              cacheWaveform: false,
              signal: controller.signal,
            })) ?? null;
          if (buffer) readout = `Tract2Vox-Lite · ${sideTag}`;
        } catch {
          if (controller.signal.aborted) return false;
        }
      } else if (
        voicePreference.value === 'neural' &&
        wb.engineStatus.value === 'python-vtl' &&
        supportsTract2Vox(speaker, extras)
      ) {
        try {
          const neuralGlottis = showPhonationDemo.value
            ? glottis
            : { ...glottis, f0_hz: effectiveSpeakerBaseF0Hz.value };
          const controls = tract2VoxControls(pose, neuralGlottis);
          const sound = await renderHeldVoice(audio, controls, 42, controller.signal, 10000);
          buffer = sound.buffer;
          readout = `Tract2Vox-Lite · ${sideTag}`;
        } catch {
          if (controller.signal.aborted) return false;
        }
      }

      if (!buffer) {
        buffer = await wb.synthesizeRange({
          mode: 'physical',
          tractParams: pose,
          tractExtras: extras,
          glottis,
          durationMs: 700,
          cacheWaveform: false,
          signal: controller.signal,
          prewarmAudioUrl: showPhonationDemo.value ? undefined : publicAssetUrl('/prewarm/' + referenceSamples.value[side === 'A' ? 'a' : 'b'] + '.mp3'),
        });
        readout = `${voiceRenderLabels.physical} · ${sideTag}`;
      }
      if (!buffer || seq !== soundSequence || controller.signal.aborted) {
        if (seq === soundSequence) phonation.value = null;
        return false;
      }
      voiceReadout.value = readout;
      return await outputHeldAudio(buffer, 'once');
    } catch {
      if (!controller.signal.aborted && seq === soundSequence) {
        phonation.value = null;
        voiceReadout.value = t('explore.audio.auditionRetry');
      }
      return false;
    } finally {
      if (noteRequest === controller) noteRequest = null;
    }
  }

  async function auditionCurrent(mode: 'once' | 'loop' = 'once'): Promise<void> {
    if (session.exploreMode.value === 'compare' && mode === 'once' && !(morphPct.value > 0 && morphPct.value < 100)) {
      if (phonation.value) stopPhonation();
      else await auditionSide(morphPct.value === 100 ? 'B' : overlayListenSide.value);
      return;
    }
    if (sourceSound.value && session.exploreMode.value === 'compare' && mode === 'once') {
      if (phonation.value) stopPhonation();
      else await auditionSide(overlayListenSide.value);
      return;
    }
    if (sourceSound.value && session.exploreMode.value === 'single') {
      if (phonation.value) stopPhonation();
      else await auditionSource(sourceSound.value);
      return;
    }
    if (phonation.value === mode) {
      stopPhonation();
      return;
    }
    if (phonation.value || wb.isPlaying.value) stopPhonation();
    loopAudio ??= new AudioContext();
    const seq = ++soundSequence;
    phonation.value = mode;
    void warmDefaultVoice();
    await loopAudio.resume();
    if (seq !== soundSequence || disposed || loopAudio.state === 'closed') return;
    if (mode === 'loop' && (await startVtlLiveLoopIfApplicable(seq))) {
      return;
    }
    if (seq === soundSequence) await renderCurrentVoice(mode);
  }

  async function auditionSequentialAb(): Promise<void> {
    const doneA = await auditionSide('A');
    if (!doneA || disposed) return;
    const gapSeq = soundSequence;
    await new Promise<void>((resolve) => {
      compareAuditionTimer = window.setTimeout(() => {
        compareAuditionTimer = null;
        resolve();
      }, 180);
    });
    if (gapSeq !== soundSequence || disposed) return;
    await auditionSide('B');
  }

  watch(controlSignature, scheduleLoopUpdate);
  watch([() => wb.engineStatus.value, () => fixedControls.value.compatible, voicePreference], () => {
    void warmDefaultVoice();
  });

  function dispose(): void {
    disposed = true;
    stopPhonation();
    warmVoiceRequest?.abort();
    void loopAudio?.close();
    loopAudio = null;
  }

  return {
    phonation,
    voicePreference,
    voiceReadout,
    neuralStatus,
    animatedSide,
    animatedPose,
    sourceAudioScale,
    contrastAudioScale,
    sourceAudioCacheKey,
    contrastAudioCacheKey,
    stopPhonation,
    auditionSource,
    auditionSide,
    auditionCurrent,
    auditionSequentialAb,
    auditionCreakyDemo,
    warmDefaultVoice,
    scheduleLoopUpdate,
    dispose,
  };
}
