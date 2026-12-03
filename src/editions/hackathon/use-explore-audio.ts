import { computed, ref, shallowRef, watch, type ComputedRef, type Ref } from 'vue';
import { PHONATION_M27_ANCHORS, SAMPLE_RATE_HZ } from '@vocalcut/core';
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
import type { ExploreCase, ExplorePose } from './cases';
import { buildSourcePronunciationWithProsody, loadSourcePhoneRecording } from './source-pronunciation';
import { normalizeSourceIpa } from './zhihu-content';
import { preloadPtbIpaPresets, resolvePtbIpaPose } from '@/data/ptb-ipa-presets';
import { loadDefaultIpaPoses } from '@/data/ipa-pose-sets';
import { textPoseSource } from '@/data/ipa-pose-source';
import { phoneTraits } from '@/data/ipa-segments';
import { splitIpaToPhonemes } from '@/components/research/research-utils';
import { buildQuickIpaClip, canSynthesizeQuickIpa } from '@/components/research/quick-ipa';
import {
  MIN_NORMALIZE_PEAK,
  PEAK_AUDIO_TARGET,
  applyPeakAudioGain,
  measureAudioBufferPeak,
  synthesisGainMode,
  voiceRenderLabels,
  voiceRenderMode,
} from '@/data/voice-renderer';
import { textProsodyEnabled } from '@/data/prosody-model';
import { trackFrameAt } from '@/components/research/annotation-edit';
import * as session from './session';
import suanAudio from './recordings/suan.mp3?url';
import swanAudio from './recordings/swan.mp3?url';
import modalAudio from './recordings/modal.mp3?url';
import breathyAudio from './recordings/breathy.mp3?url';

export type ExploreSide = 'A' | 'B';
export type RecordingMethod = 'neural' | 'physical';
export type SourceSoundState = { ipa: string; phones: string[]; preview?: string };
export type RecordingTrack = Pick<typeof import('./recordings/suan.json'), 'animation' | 'acoustics'>;

export interface ExploreAudioDeps {
  wb: ReturnType<typeof useWorkbenchStore>;
  activeCase: ComputedRef<ExploreCase>;
  showRecordings: ComputedRef<boolean>;
  showPhonationDemo: ComputedRef<boolean>;
  referenceSamples: ComputedRef<{ a: string; b: string }>;
  sourceSound: Ref<SourceSoundState | null>;
  contrastIpa: Ref<string>;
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

export const RECORDING_LENGTH_SMP = 31200;
export const RECORDING_DURATION_SEC = RECORDING_LENGTH_SMP / SAMPLE_RATE_HZ;
export const RECORDED_TAKE_META = {
  A: { url: suanAudio, title: '算', start_smp: 2160, end_smp: 30720 },
  B: { url: swanAudio, title: 'swan', start_smp: 8880, end_smp: 43200 },
} as const;

const METHOD_STORAGE_KEY = 'vocalcut.explore.recording-method.v1';

export function useExploreAudio(deps: ExploreAudioDeps) {
  const {
    wb,
    activeCase,
    showRecordings,
    showPhonationDemo,
    referenceSamples,
    sourceSound,
    contrastIpa,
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

  const recordingPositionSmp = ref(0);
  const recordingSlow = ref(false);
  const recordingMethod = ref<RecordingMethod>('neural');
  const loadingRecordingTracks = ref(false);
  const neuralTracks = shallowRef<Record<ExploreSide, RecordingTrack> | null>(null);
  const physicalTracks = shallowRef<Record<ExploreSide, RecordingTrack> | null>(null);

  const sourceAudioScale = ref(1);
  const contrastAudioScale = ref(1);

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
  let methodRequest = 0;
  let disposed = false;

  const recordedPeaks = new Map<ExploreSide, number>();
  let recordedPlayback: {
    controller: AbortController;
    tracks: {
      media: HTMLAudioElement;
      source: MediaElementAudioSourceNode;
      gain: GainNode;
      pan: StereoPannerNode;
    }[];
  } | null = null;
  let recordedFrame = 0;

  const fixedControls = computed(() => ({
    values: tract2VoxControls(wb.currentTractParams.value, wb.currentGlottisParams.value),
    compatible: supportsTract2Vox(
      wb.project.value.voices[wb.activeVoiceId.value]?.speaker ?? 'JD2',
      wb.currentTractExtras.value,
    ),
    device: voicePreference.value,
    speaker: wb.project.value.voices[wb.activeVoiceId.value]?.speaker,
    extras: wb.currentTractExtras.value,
    root: [wb.currentTractParams.value.TRX, wb.currentTractParams.value.TRY],
  }));
  const controlSignature = computed(() => JSON.stringify(fixedControls.value));

  const recordingTracks = computed<Record<ExploreSide, RecordingTrack> | null>(() => {
    if (recordingMethod.value === 'physical' && physicalTracks.value) return physicalTracks.value;
    return neuralTracks.value;
  });

  function recordingTimeSec(side: ExploreSide): number {
    const take = RECORDED_TAKE_META[side];
    const position = recordingPositionSmp.value / RECORDING_LENGTH_SMP;
    return (take.start_smp + Math.round(position * (take.end_smp - take.start_smp))) / SAMPLE_RATE_HZ;
  }

  async function ensureRecordingTracks(method: RecordingMethod = recordingMethod.value): Promise<void> {
    if (method === 'neural' && neuralTracks.value) return;
    if (method === 'physical' && physicalTracks.value) return;
    const request = ++methodRequest;
    loadingRecordingTracks.value = true;
    try {
      if (method === 'physical') {
        const [a, b] = await Promise.all([
          import('./recordings/suan-physical.json'),
          import('./recordings/swan-physical.json'),
        ]);
        if (request !== methodRequest || disposed) return;
        physicalTracks.value = { A: a.default, B: b.default };
      } else {
        const [a, b] = await Promise.all([
          import('./recordings/suan.json'),
          import('./recordings/swan.json'),
        ]);
        if (request !== methodRequest || disposed) return;
        neuralTracks.value = { A: a.default, B: b.default };
      }
    } catch {
      if (request === methodRequest && !disposed) {
        wb.pushToast(
          method === 'physical' ? '物理重建轨迹未能载入，请重试。' : '神经重建轨迹未能载入，请重试。',
          'warning',
        );
      }
    } finally {
      if (request === methodRequest) loadingRecordingTracks.value = false;
    }
  }

  async function setRecordingMethod(method: RecordingMethod): Promise<void> {
    await ensureRecordingTracks(method);
    if (disposed) return;
    if (method === 'physical' && !physicalTracks.value) return;
    recordingMethod.value = method;
    try {
      localStorage.setItem(METHOD_STORAGE_KEY, method);
    } catch {
      /* Keep the session choice. */
    }
  }

  function initRecordingPreference(): void {
    void ensureRecordingTracks('neural');
    try {
      if (localStorage.getItem(METHOD_STORAGE_KEY) === 'physical') {
        void setRecordingMethod('physical');
      }
    } catch {
      /* Storage unavailable */
    }
  }

  function stopPhonation(): void {
    animatedPose.value = null;
    soundSequence++;
    sourceAudioRequest?.abort();
    sourceAudioRequest = null;
    if (recordedPlayback) {
      recordedPlayback.controller.abort();
      cancelAnimationFrame(recordedFrame);
      for (const { media, source, gain, pan } of recordedPlayback.tracks) {
        media.pause();
        source.disconnect();
        gain.disconnect();
        pan.disconnect();
      }
      recordedPlayback = null;
    }
    phonation.value = null;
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

  function seekRecording(sample: number): void {
    if (recordedPlayback) stopPhonation();
    recordingPositionSmp.value = Math.max(0, Math.min(RECORDING_LENGTH_SMP, sample));
  }

  function waitForRecording(
    media: HTMLAudioElement,
    event: 'canplay' | 'seeked',
    signal: AbortSignal,
  ): Promise<void> {
    return new Promise((resolve, reject) => {
      signal.throwIfAborted();
      const listener = new AbortController();
      const finish = () => {
        listener.abort();
        signal.removeEventListener('abort', aborted);
      };
      const aborted = () => {
        finish();
        reject(signal.reason);
      };
      signal.addEventListener('abort', aborted, { once: true });
      media.addEventListener(event, () => { finish(); resolve(); }, { once: true, signal: listener.signal });
      media.addEventListener('error', () => { finish(); reject(new Error('录音读取失败')); }, { once: true, signal: listener.signal });
    });
  }

  async function auditionRecordings(
    sides: readonly ExploreSide[],
    opts?: { restart?: boolean },
  ): Promise<boolean> {
    const startRatio =
      opts?.restart || recordingPositionSmp.value >= RECORDING_LENGTH_SMP - 480
        ? 0
        : recordingPositionSmp.value / RECORDING_LENGTH_SMP;
    stopPhonation();
    if (startRatio === 0) recordingPositionSmp.value = 0;
    const mySeq = soundSequence;
    phonation.value = 'once';
    voiceReadout.value = '正在准备原音…';
    const controller = new AbortController();
    const playback: NonNullable<typeof recordedPlayback> = { controller, tracks: [] };
    recordedPlayback = playback;
    const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(8000)]);
    const autoGain = synthesisGainMode.value === 'peak';
    const rateFactor = recordingSlow.value ? 0.5 : 1;
    const remainingDurationSec = RECORDING_DURATION_SEC * (1 - startRatio) / rateFactor;

    try {
      const context = (loopAudio ??= new AudioContext());
      const resume = context.resume();
      const tracks = await Promise.all(
        sides.map(async (side) => {
          const take = RECORDED_TAKE_META[side];
          const media = new Audio();
          const source = context.createMediaElementSource(media);
          const gain = context.createGain();
          const pan = context.createStereoPanner();
          pan.pan.value = sides.length === 1 ? 0 : side === 'A' ? -1 : 1;
          gain.gain.value = 0;
          source.connect(gain).connect(pan).connect(context.destination);
          playback.tracks.push({ media, source, gain, pan });
          media.preservesPitch = true;
          const ready = waitForRecording(media, 'canplay', signal);
          media.src = take.url;
          media.preload = 'auto';
          const startSec =
            (take.start_smp + Math.round(startRatio * (take.end_smp - take.start_smp))) / SAMPLE_RATE_HZ;
          const fullDurSec = (take.end_smp - take.start_smp) / SAMPLE_RATE_HZ;
          const peakPromise =
            autoGain && !recordedPeaks.has(side)
              ? (async () => {
                  const response = await fetch(take.url, { signal });
                  if (!response.ok) throw new Error('录音读取失败');
                  const peak = measureAudioBufferPeak(await context.decodeAudioData(await response.arrayBuffer()));
                  recordedPeaks.set(side, peak);
                })()
              : Promise.resolve();
          await Promise.all([resume, ready, peakPromise]);
          signal.throwIfAborted();
          const seek = waitForRecording(media, 'seeked', signal);
          media.currentTime = startSec;
          media.playbackRate = (fullDurSec / RECORDING_DURATION_SEC) * rateFactor;
          await seek;
          const peak = recordedPeaks.get(side) ?? 0;
          const amplitude =
            autoGain && Number.isFinite(peak) && peak >= MIN_NORMALIZE_PEAK ? PEAK_AUDIO_TARGET / peak : 1;
          return { media, gain, amplitude };
        }),
      );
      signal.throwIfAborted();
      await Promise.all(tracks.map(({ media }) => media.play()));
      signal.throwIfAborted();
      const startedAt = context.currentTime;
      const endAt = startedAt + remainingDurationSec;
      for (const { gain, amplitude } of tracks) {
        gain.gain.setValueAtTime(0, startedAt);
        gain.gain.linearRampToValueAtTime(amplitude, startedAt + 0.005);
        gain.gain.setValueAtTime(amplitude, Math.max(startedAt + 0.006, endAt - 0.008));
        gain.gain.linearRampToValueAtTime(0, endAt);
      }
      const speedTag = recordingSlow.value ? ' · 0.5× 慢放' : '';
      const label =
        sides.length === 2
          ? `同步原音 · 左 算 / 右 swan${speedTag}`
          : `原音 · ${RECORDED_TAKE_META[sides[0]].title}${speedTag}`;
      voiceReadout.value = autoGain ? `${label} · 自动增益` : label;

      return await new Promise<boolean>((resolve) => {
        const tick = () => {
          if (mySeq !== soundSequence || recordedPlayback !== playback) {
            resolve(false);
            return;
          }
          const elapsed = (context.currentTime - startedAt) * rateFactor;
          const progress = Math.min(1, startRatio + elapsed / RECORDING_DURATION_SEC);
          recordingPositionSmp.value = Math.round(progress * RECORDING_LENGTH_SMP);
          if (progress >= 1) {
            stopPhonation();
            resolve(true);
          } else {
            recordedFrame = requestAnimationFrame(tick);
          }
        };
        recordedFrame = requestAnimationFrame(tick);
      });
    } catch {
      if (!controller.signal.aborted) {
        stopPhonation();
        voiceReadout.value = '原音播放失败，请重试。';
      }
      return false;
    }
  }

  async function auditionRecordingsAlternate(): Promise<void> {
    overlayListenSide.value = 'A';
    const finishedA = await auditionRecordings(['A'], { restart: true });
    if (!finishedA || disposed) return;
    const gapSeq = soundSequence;
    await new Promise<void>((resolve) => {
      compareAuditionTimer = window.setTimeout(() => {
        compareAuditionTimer = null;
        resolve();
      }, 180);
    });
    if (gapSeq !== soundSequence || disposed) return;
    overlayListenSide.value = 'B';
    await auditionRecordings(['B'], { restart: true });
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
      if (seq !== soundSequence || disposed) return false;
      return new Promise<boolean>((resolve) => {
        const node = audio.createBufferSource();
        const gain = audio.createGain();
        node.buffer = buffer;
        node.connect(gain).connect(audio.destination);
        liveVoice = { source: node, gain };
        phonation.value = 'once';
        if (readout) voiceReadout.value = readout;
        animateSourceAudio(buffer, audio, node, side);
        node.onended = () => {
          gain.disconnect();
          node.disconnect();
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

  async function auditionSource(
    sound: SourceSoundState,
    updatePose = false,
    side: ExploreSide | 'preview' = 'A',
  ): Promise<boolean> {
    // Reuse cached side A buffer when speed and pose have not changed.
    if (
      side === 'A' &&
      !updatePose &&
      session.exploreSourceAudio.value &&
      sourceAudioScale.value === sourceDurationScale.value &&
      sourceSound.value?.ipa === sound.ipa
    ) {
      return await playCachedBuffer(
        session.exploreSourceAudio.value,
        'A',
        voiceRenderLabels[voicePreference.value],
      );
    }

    stopPhonation();
    const durationScale = sourceDurationScale.value;
    const controller = new AbortController();
    sourceAudioRequest = controller;
    const { signal } = controller;
    const seq = soundSequence;
    phonation.value = 'once';
    voiceReadout.value = '正在准备试听…';
    const voiceId = wb.activeVoiceId.value;
    const speaker = wb.project.value.voices[voiceId]?.speaker ?? 'JD2';
    const f0Hz = wb.project.value.voices[voiceId]?.f0_ref_hz ?? wb.currentGlottisParams.value.f0_hz;
    const phone = sound.phones.length === 1 ? sound.phones[0] : undefined;

    try {
      const audio = (loopAudio ??= new AudioContext());
      await audio.resume();
      signal.throwIfAborted();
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

      const take = phone ? await loadSourcePhoneRecording(phone, audio, signal).catch(() => undefined) : undefined;
      signal.throwIfAborted();
      let buffer = take?.buffer;
      if (!buffer) {
        if (!canSynthesizeQuickIpa(sound.ipa)) throw new Error(`暂无 [${sound.ipa}] 的可用实录。`);
        await posesReady;
        signal.throwIfAborted();
        const phrase =
          phone && !phoneTraits(phone).vowel
            ? buildQuickIpaClip({ symbol: phone, category: 'consonant', nameZh: phone }, speaker, voiceId, durationScale)
            : await buildSourcePronunciationWithProsody(sound.ipa, speaker, voiceId, f0Hz, durationScale, {
                useNeuralProsody: textProsodyEnabled.value,
                signal,
              });
        signal.throwIfAborted();

        buffer =
          (await wb.synthesizeRange({
            annotation: true,
            phrase,
            speaker,
            f0Hz,
            returnControlTrack: true,
            mode: voicePreference.value,
            ipaPoseSource: textPoseSource.value,
            cacheWaveform: false,
            signal,
          })) ?? undefined;
      }
      signal.throwIfAborted();
      if (!buffer) throw new Error(`[${sound.ipa}] 未能生成试听音频。`);

      let clip = buffer;
      if (take) {
        const first = Math.round(take.start * buffer.sampleRate);
        const length = Math.min(buffer.length - first, Math.round((take.end - take.start) * buffer.sampleRate));
        const cut = audio.createBuffer(buffer.numberOfChannels, length, buffer.sampleRate);
        for (let c = 0; c < buffer.numberOfChannels; c++) {
          cut.copyToChannel(buffer.getChannelData(c).subarray(first, first + length), c);
        }
        clip = cut;
      }

      if (side === 'B') {
        contrastIpa.value = sound.ipa;
        session.exploreContrastAudio.value = clip;
        contrastAudioScale.value = durationScale;
        session.exploreCompareIpaB.value = '[' + sound.ipa + ']';
        session.exploreCompareLabelB.value = '原文音 B';
        if (previewPose) {
          poseB.value = { ...previewPose.params };
          extrasB.value = cloneTractExtras(previewPose.extras);
        }
        session.exploreMode.value = 'compare';
        overlayListenSide.value = 'B';
        applyMorph(100);
        void syncCompareStatesToStore();
      } else if (side === 'A') {
        session.exploreSourceAudio.value = clip;
        sourceAudioScale.value = durationScale;
      }

      const node = audio.createBufferSource();
      const gain = audio.createGain();
      node.buffer = buffer;
      animateSourceAudio(buffer, audio, node, side === 'B' ? 'B' : 'A');
      node.connect(gain).connect(audio.destination);
      liveVoice = { source: node, gain };
      voiceReadout.value = take ? '国际音标表 Plus 实录' : voiceRenderLabels[voicePreference.value];

      return await new Promise<boolean>((resolve) => {
        node.onended = () => {
          const completedNaturally = liveVoice?.source === node && seq === soundSequence;
          if (liveVoice?.source === node) animatedPose.value = null;
          node.disconnect();
          gain.disconnect();
          if (liveVoice?.source === node) {
            liveVoice = null;
            phonation.value = null;
          }
          resolve(completedNaturally);
        };
        if (take) node.start(0, take.start, take.end - take.start);
        else node.start();
      });
    } catch (error) {
      if (!signal.aborted) {
        phonation.value = null;
        voiceReadout.value = error instanceof Error ? error.message : '发音试听失败，请重试。';
      }
      return false;
    } finally {
      if (sourceAudioRequest === controller) sourceAudioRequest = null;
    }
  }

  async function warmDefaultVoice(): Promise<void> {
    if (
      sourceSound.value ||
      showRecordings.value ||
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
        ? 'VTL 2.4 实时连续发声'
        : neuralStatus.value === 'warming'
          ? 'VTL 2.4 实时连续发声 · Tract2Vox-Lite 预热中'
          : 'VTL 2.4 实时连续发声';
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
    if (!liveVoice && !vtlLiveStream?.isRunning) voiceReadout.value = '正在准备发声…';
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
            ? 'Tract2Vox-Lite 本页缓存'
            : `Tract2Vox-Lite · ${sound.device.toUpperCase()} ${sound.modelMs} ms · 可播放 ${Math.round(performance.now() - started)} ms`;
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
          prewarmAudioUrl: exactRef && !showPhonationDemo.value ? '/prewarm/' + referenceSamples.value.a + '.mp3' : undefined,
        });
        readout =
          wb.engineStatus.value !== 'python-vtl'
            ? '预渲染稳态核循环'
            : settings.device === 'physical'
              ? voiceRenderLabels.physical
              : neuralStatus.value === 'warming'
                ? 'VTL 物理替代 · Tract2Vox-Lite 预热中'
                : 'VTL 物理替代';
      }
      if (controller.signal.aborted || seq !== soundSequence) return false;
      if (!buffer) {
        voiceReadout.value = liveVoice ? '保留上一次发声，当前构型未生成' : '当前构型没有可播放的音频';
        if (!liveVoice) phonation.value = null;
        return false;
      }
      voiceReadout.value = (mode === 'loop' && liveVoice ? '平滑衔接 · ' : '') + readout;
      return await outputHeldAudio(buffer, mode);
    } finally {
      if (noteRequest === controller) {
        noteRequest = null;
        if (mode === 'loop') scheduleLoopUpdate();
      }
    }
  }

  async function auditionCreakyDemo(): Promise<boolean> {
    stopPhonation();
    const seq = soundSequence;
    const controller = new AbortController();
    noteRequest = controller;
    phonation.value = 'once';
    session.exploreKanshanMood.value = 'sway';
    voiceReadout.value = '正在合成嘎裂 [a̰]…';
    const creakyGlottis: GlottisM27Params = { ...PHONATION_M27_ANCHORS.creaky };
    try {
      const audio = (loopAudio ??= new AudioContext());
      await audio.resume();
      if (seq !== soundSequence || controller.signal.aborted) return false;

      let buffer: AudioBuffer | null = null;
      let readout = '';
      const speaker = wb.project.value.voices[wb.activeVoiceId.value]?.speaker ?? 'JD2';
      const canNeural =
        voicePreference.value === 'neural' &&
        wb.engineStatus.value === 'python-vtl' &&
        supportsTract2Vox(speaker, extrasA.value);

      if (canNeural) {
        try {
          const controls = tract2VoxControls(poseA.value, creakyGlottis);
          const sound = await renderHeldVoice(audio, controls, 50, controller.signal, 12000);
          buffer = sound.buffer;
          readout = 'Tract2Vox-Lite · 嘎裂 [a̰]';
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
        readout = 'VTL 2.4 · 嘎裂 [a̰]';
      }
      if (!buffer || seq !== soundSequence || controller.signal.aborted) {
        if (seq === soundSequence) {
          phonation.value = null;
          voiceReadout.value = '嘎裂示例需启动本地引擎后实时合成。';
        }
        return false;
      }
      voiceReadout.value = readout;
      return await outputHeldAudio(buffer, 'once');
    } catch {
      if (!controller.signal.aborted && seq === soundSequence) {
        phonation.value = null;
        voiceReadout.value = '嘎裂声合成失败，请检查本地引擎连接。';
      }
      return false;
    } finally {
      if (noteRequest === controller) noteRequest = null;
    }
  }

  async function auditionSide(side: ExploreSide): Promise<boolean> {
    if (side === 'A' && sourceSound.value) {
      return await auditionSource(sourceSound.value);
    }
    if (side === 'B' && contrastIpa.value && session.exploreContrastAudio.value) {
      if (contrastAudioScale.value !== sourceDurationScale.value) {
        const ipa = contrastIpa.value;
        return await auditionSource({ ipa, phones: splitIpaToPhonemes(normalizeSourceIpa(ipa)) }, true, 'B');
      }
      return await playCachedBuffer(
        session.exploreContrastAudio.value,
        'B',
        voiceRenderLabels[voicePreference.value],
      );
    }
    if (showRecordings.value) {
      // Keep single-mode recording canvas synchronized with the auditioned side.
      overlayListenSide.value = side;
      return await auditionRecordings([side], { restart: true });
    }

    stopPhonation();
    const seq = soundSequence;
    const controller = new AbortController();
    noteRequest = controller;
    phonation.value = 'once';
    session.exploreKanshanMood.value = 'sway';

    if (showPhonationDemo.value) {
      try {
        const audio = (loopAudio ??= new AudioContext());
        await audio.resume();
        const response = await fetch(side === 'A' ? modalAudio : breathyAudio, { signal: controller.signal });
        if (!response.ok) throw new Error('试听资源不可用');
        const decoded = await audio.decodeAudioData(await response.arrayBuffer());
        if (seq !== soundSequence || controller.signal.aborted) return false;
        voiceReadout.value = side === 'A' ? 'VTL 2.4 · 常态 [a]' : 'VTL 2.4 · 气声 [a̤]';
        return await outputHeldAudio(decoded, 'once');
      } catch {
        if (!controller.signal.aborted && seq === soundSequence) {
          phonation.value = null;
          voiceReadout.value = '发声示例读取失败，请重试。';
        }
        return false;
      } finally {
        if (noteRequest === controller) noteRequest = null;
      }
    }

    try {
      const audio = (loopAudio ??= new AudioContext());
      await audio.resume();
      if (seq !== soundSequence || controller.signal.aborted) return false;

      const pose = side === 'A' ? poseA.value : poseB.value;
      const extras = side === 'A' ? extrasA.value : extrasB.value;
      const rawCasePose = side === 'A' ? activeCase.value.poseA : activeCase.value.poseB;
      const glottis = extractGlottisFromExplorePose(rawCasePose);
      const speaker = wb.project.value.voices[wb.activeVoiceId.value]?.speaker ?? 'JD2';

      let buffer: AudioBuffer | null = null;
      let readout = '';

      if (
        voicePreference.value === 'neural' &&
        wb.engineStatus.value === 'python-vtl' &&
        supportsTract2Vox(speaker, extras)
      ) {
        try {
          const controls = tract2VoxControls(pose, glottis);
          const sound = await renderHeldVoice(audio, controls, 42, controller.signal, 10000);
          buffer = sound.buffer;
          readout = `Tract2Vox-Lite · 音 ${side}`;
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
          prewarmAudioUrl: '/prewarm/' + referenceSamples.value[side === 'A' ? 'a' : 'b'] + '.mp3',
        });
        readout = `${voiceRenderLabels.physical} · 音 ${side}`;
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
        voiceReadout.value = '试听失败，请重试。';
      }
      return false;
    } finally {
      if (noteRequest === controller) noteRequest = null;
    }
  }

  async function auditionCurrent(mode: 'once' | 'loop' = 'once'): Promise<void> {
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
    if (showRecordings.value) {
      if (recordedPlayback) stopPhonation();
      else await auditionRecordings(session.exploreMode.value === 'compare' ? ['A', 'B'] : [overlayListenSide.value]);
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
    session.exploreKanshanMood.value = 'sway';
    void warmDefaultVoice();
    await loopAudio.resume();
    if (seq !== soundSequence) return;
    if (mode === 'loop' && (await startVtlLiveLoopIfApplicable(seq))) {
      return;
    }
    if (seq === soundSequence) await renderCurrentVoice(mode);
  }

  async function auditionSequentialAb(): Promise<void> {
    if (showRecordings.value) {
      await auditionRecordingsAlternate();
      return;
    }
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
  watch([() => wb.engineStatus.value, () => fixedControls.value.compatible, voicePreference, showRecordings], () => {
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
    recordingPositionSmp,
    recordingSlow,
    recordingMethod,
    loadingRecordingTracks,
    recordingTracks,
    sourceAudioScale,
    contrastAudioScale,
    recordingTimeSec,
    ensureRecordingTracks,
    setRecordingMethod,
    initRecordingPreference,
    stopPhonation,
    seekRecording,
    auditionRecordings,
    auditionRecordingsAlternate,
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
