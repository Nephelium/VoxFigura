<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { SAMPLE_RATE_HZ } from '@vocalcut/core';
import { useWorkbenchStore } from '@/stores/workbench';
import { isStageAudioTrack, mixStageTrackSettings, readTimeline } from './nle-timeline';
import { MOVIE_HEIGHT, MOVIE_WIDTH, visualLimit } from './stage-scene';
import { prepareStageAudio, stageAudioIssueLabels, stageAudioIssueMessage, stageAudioIssues } from './stage-audio';
import { synthesisGainMode, voiceRenderMode } from '@/data/voice-renderer';
import { movieFormat, recordStageMovie } from './stage-movie';
import { triggerDownload } from '@/components/modals/download';
import IconSvg from '@/components/common/IconSvg.vue';
import CustomSelect, { type SelectOption } from '@/components/common/CustomSelect.vue';
import { mixTimeline, renderStageMp4, type StageExportRange } from './stage-mp4';
import { useI18n } from '@/i18n';

const { t } = useI18n();
const VIDEO_FORMAT_OPTIONS: ReadonlyArray<SelectOption<'mp4' | 'webm'>> = [
  { value: 'mp4', label: 'MP4 · H.264' },
  { value: 'webm', label: 'WebM' },
];
const FPS_OPTIONS: ReadonlyArray<SelectOption<30 | 60>> = [
  { value: 30, label: '30 fps' },
  { value: 60, label: '60 fps' },
];
const AUDIO_FORMAT_OPTIONS = computed<ReadonlyArray<SelectOption<'wav' | 'flac' | 'mp3' | 'm4a'>>>(() => [
  { value: 'wav', label: t('studio.movieExport.audioWav') },
  { value: 'flac', label: t('studio.movieExport.audioFlac') },
  { value: 'mp3', label: t('studio.movieExport.audioMp3') },
  { value: 'm4a', label: t('studio.movieExport.audioM4a') },
]);

const isStaticWeb = __APP_STATIC_WEB__;
const format = ref<'mp4' | 'webm'>('mp4');
const audioFormat = ref<'wav' | 'flac' | 'mp3' | 'm4a'>('wav');
const store = useWorkbenchStore();
const fps = ref<30 | 60>(store.project.value.settings.fps === 30 ? 30 : 60);
const rangeMode = ref<'full' | 'custom'>('full');
const rangeStartSec = ref(0);
const rangeEndSec = ref(0);
const detectedEncoderLabel = ref('');
const browserMp4Probe = ref<{ checked: boolean; supported: boolean; audioAacSupported: boolean; reason: string }>({
  checked: false,
  supported: true,
  audioAacSupported: true,
  reason: '',
});
let userPickedFormat = false;
function selectFormat(v: unknown) {
  userPickedFormat = true;
  format.value = v === 'webm' ? 'webm' : 'mp4';
}
let probeSeq = 0;
let encoderProbeController: AbortController | undefined;

const clips = computed(() => mixStageTrackSettings(store.project.value, readTimeline(store.project.value, store.activeClipId.value)));
const totalDurationSmp = computed(() => Math.max(0, ...clips.value.map(c => c.endSmp)));
const totalDurationSec = computed(() => totalDurationSmp.value / SAMPLE_RATE_HZ);

watch(totalDurationSec, dur => {
  if (rangeEndSec.value <= 0 || rangeEndSec.value > dur) {
    rangeEndSec.value = Math.round(dur * 100) / 100;
  }
  if (rangeStartSec.value >= rangeEndSec.value) {
    rangeStartSec.value = 0;
  }
}, { immediate: true });

const activeRange = computed<StageExportRange | undefined>(() => {
  if (rangeMode.value !== 'custom' || totalDurationSmp.value <= 0) return undefined;
  const startSmp = Math.max(0, Math.min(totalDurationSmp.value, Math.round(rangeStartSec.value * SAMPLE_RATE_HZ)));
  const endSmp = Math.max(0, Math.min(totalDurationSmp.value, Math.round(rangeEndSec.value * SAMPLE_RATE_HZ)));
  return { startSmp, endSmp };
});
const rangeInvalid = computed(() => {
  if (rangeMode.value !== 'custom') return '';
  if (!Number.isFinite(rangeStartSec.value) || !Number.isFinite(rangeEndSec.value)) return t('studio.movieExport.rangeInvalidNum');
  if (rangeStartSec.value < 0 || rangeEndSec.value > totalDurationSec.value + 0.01) return t('studio.movieExport.rangeOutOfBounds');
  if (rangeEndSec.value - rangeStartSec.value < 0.05) return t('studio.movieExport.rangeMinDur');
  return '';
});
const exportDurationSec = computed(() => {
  if (rangeMode.value === 'custom' && activeRange.value) {
    return Math.max(0, (activeRange.value.endSmp - activeRange.value.startSmp) / SAMPLE_RATE_HZ);
  }
  return totalDurationSec.value;
});
const estimatedFrames = computed(() => Math.ceil(exportDurationSec.value * (format.value === 'mp4' ? fps.value : 30)));
const estimatedSizeMb = computed(() => {
  const sec = exportDurationSec.value;
  if (sec <= 0) return '0 MB';
  const mbps = format.value === 'mp4' ? (fps.value === 60 ? 11.5 : 7.2) : 8.2;
  const mb = (sec * mbps) / 8;
  return mb < 1 ? `${Math.max(0.1, mb).toFixed(1)} MB` : `${mb.toFixed(1)} MB`;
});

const hasAudibleClips = computed(() => clips.value.some(c => isStageAudioTrack(c.track) && !c.muted && c.gain !== 0));
const audioIssues = computed(() => stageAudioIssues(store.project.value, store.activeClipId.value, clips.value));
const audioIssueLabels = computed(() => stageAudioIssueLabels(audioIssues.value));
const skipMissingAudio = ref(false);
const skippedClipIds = computed(() => new Set(skipMissingAudio.value ? audioIssues.value.map(issue => issue.clipId) : []));
const audioIssueLimit = computed(() => audioIssues.value.length && !skipMissingAudio.value
  ? stageAudioIssueMessage(audioIssues.value[0])
  : '');
const hasAudibleAfterSkip = computed(() => clips.value.some(c =>
  isStageAudioTrack(c.track) && !c.muted && c.gain !== 0 && !skippedClipIds.value.has(c.id)));
const browserMp4Limit = computed(() => {
  if (!isStaticWeb || format.value !== 'mp4' || !browserMp4Probe.value.checked) return '';
  if (!browserMp4Probe.value.supported) {
    return browserMp4Probe.value.reason || t('studio.movieExport.webNoH264');
  }
  if (hasAudibleClips.value && !browserMp4Probe.value.audioAacSupported) {
    return t('studio.movieExport.webNoAac');
  }
  return '';
});
const limit = computed(() => browserMp4Limit.value || (format.value === 'webm' && !movieFormat() ? t('studio.movieExport.noWebm') : !clips.value.length ? t('studio.movieExport.noClips') :
  rangeInvalid.value || visualLimit(store.project.value, clips.value) || audioIssueLimit.value));
const audioMixLimit = computed(() => !hasAudibleClips.value ? t('studio.movieExport.noAudioTracks') :
  rangeInvalid.value || audioIssueLimit.value || (!hasAudibleAfterSkip.value ? t('studio.movieExport.noAudioTracks') : ''));

const busy = ref(false);
const audioBusy = ref(false);
const percent = ref(0);
const message = ref('');
const preparingAudio = ref(false);
const encoderLabel = ref('');
let controller: AbortController | undefined;

async function probeEncoder() {
  if (format.value !== 'mp4') return;
  const seq = ++probeSeq;
  encoderProbeController?.abort();
  if (isStaticWeb) {
    try {
      const { probeBrowserMp4Encoder } = await import('@/utils/browser-mp4-encoder');
      const result = await probeBrowserMp4Encoder(MOVIE_WIDTH, MOVIE_HEIGHT, fps.value, SAMPLE_RATE_HZ, 2);
      if (seq !== probeSeq) return;
      browserMp4Probe.value = {
        checked: true,
        supported: result.supported,
        audioAacSupported: result.audioAacSupported,
        reason: result.reason ?? '',
      };
      detectedEncoderLabel.value = result.supported ? result.label : '';
      if ((!result.supported || (hasAudibleClips.value && !result.audioAacSupported)) && !userPickedFormat && movieFormat()) {
        format.value = 'webm';
      }
    } catch {
      // Non-fatal browser capability preflight
    }
    return;
  }
  const next = new AbortController();
  encoderProbeController = next;
  try {
    const resp = await fetch('/api/studio/encoder?fps=' + fps.value, {
      signal: AbortSignal.any([next.signal, AbortSignal.timeout(8000)]),
    });
    if (!resp.ok || next.signal.aborted || seq !== probeSeq) return;
    const data = await resp.json().catch(() => ({})) as { encoderLabel?: string };
    if (typeof data.encoderLabel === 'string') detectedEncoderLabel.value = data.encoderLabel;
  } catch {
    // Non-fatal preflight probe
  }
}

function setRangeFromPlayhead(edge: 'start' | 'end') {
  const sec = Math.round((store.playheadSmp.value / SAMPLE_RATE_HZ) * 100) / 100;
  if (edge === 'start') {
    rangeStartSec.value = Math.max(0, Math.min(totalDurationSec.value, sec));
    if (rangeEndSec.value <= rangeStartSec.value) {
      rangeEndSec.value = Math.round(totalDurationSec.value * 100) / 100;
    }
  } else {
    rangeEndSec.value = Math.max(0, Math.min(totalDurationSec.value, sec));
    if (rangeStartSec.value >= rangeEndSec.value) rangeStartSec.value = 0;
  }
}

function cancel(reason?: string) {
  if (controller && (busy.value || audioBusy.value)) {
    controller.abort();
    if (reason) message.value = reason;
  }
}
onMounted(() => { void probeEncoder(); });
onBeforeUnmount(() => {
  probeSeq++;
  encoderProbeController?.abort();
  cancel();
});
watch([format, fps], () => {
  if (!busy.value && format.value === 'mp4') void probeEncoder();
});
watch([format, rangeMode], () => {
  if (!busy.value && !audioBusy.value) message.value = '';
});
watch(() => store.project.value.settings.fps, projectFps => {
  if (!busy.value) fps.value = projectFps === 30 ? 30 : 60;
});
watch([
  () => store.project.value.id,
  store.activeClipId,
  store.computeDevice,
  voiceRenderMode,
  synthesisGainMode,
  store.customSpeakerAudioBase64,
  store.customSpeakerName,
], () => cancel(t('studio.movieExport.configChangedAbort')));
watch(() => store.project.value.id, () => { skipMissingAudio.value = false; });
defineExpose({ isBusy: () => busy.value || audioBusy.value });

async function save() {
  if (busy.value || audioBusy.value || limit.value) return;
  controller = new AbortController();
  busy.value = true;
  percent.value = 0;
  message.value = '';
  encoderLabel.value = detectedEncoderLabel.value;
  try {
    const project = store.project.value;
    const phraseId = store.activeClipId.value;
    const timeline = clips.value;
    const exportRange = activeRange.value;
    const skipClipIds = skippedClipIds.value;
    preparingAudio.value = true;
    const sound = await prepareStageAudio(store, project, phraseId, timeline, exportRange?.startSmp ?? 0, controller.signal, { skipClipIds });
    preparingAudio.value = false;
    const advance = (n: number) => { percent.value = Math.floor(n * 100); };
    const movie = format.value === 'mp4'
      ? await renderStageMp4(project, phraseId, timeline, sound, fps.value, controller.signal, advance,
          label => { encoderLabel.value = label; detectedEncoderLabel.value = label; }, exportRange)
      : await recordStageMovie(project, phraseId, timeline, sound, controller.signal, advance, exportRange);
    const suffix = exportRange ? `-${rangeStartSec.value.toFixed(1)}s_${rangeEndSec.value.toFixed(1)}s` : '';
    triggerDownload(movie, (project.name || project.id) + suffix + '.' + format.value);
    message.value = skipClipIds.size
      ? t('studio.movieExport.exportedVideoSkipped', { fmt: format.value.toUpperCase(), count: skipClipIds.size })
      : t('studio.movieExport.exportedVideo', { fmt: format.value.toUpperCase() });
  } catch (e) {
    if (!message.value) {
      message.value = controller?.signal.aborted ? t('studio.movieExport.cancelled') : (e instanceof Error ? e.message : t('studio.movieExport.failed'));
    }
  } finally {
    controller = undefined;
    busy.value = false;
    preparingAudio.value = false;
  }
}

async function saveSequenceAudioMix() {
  if (busy.value || audioBusy.value || audioMixLimit.value) return;
  controller = new AbortController();
  audioBusy.value = true;
  message.value = '';
  const ext = audioFormat.value;
  try {
    const project = store.project.value;
    const phraseId = store.activeClipId.value;
    const timeline = clips.value;
    const exportRange = activeRange.value;
    const fromSmp = exportRange?.startSmp ?? 0;
    const skipClipIds = skippedClipIds.value;
    const sound = await prepareStageAudio(store, project, phraseId, timeline, fromSmp, controller.signal, { skipClipIds });
    controller.signal.throwIfAborted();
    const endSmp = exportRange?.endSmp ?? Math.max(0, ...sound.map(p => p.startSmp + p.lengthSmp));
    const spanSmp = Math.max(0, endSmp - fromSmp);
    const wav = spanSmp > 0 ? await mixTimeline(sound, spanSmp, fromSmp) : undefined;
    if (!wav) throw new Error(t('studio.movieExport.noValidAudio'));
    controller.signal.throwIfAborted();
    let blob = wav;
    if (ext !== 'wav') {
      if (__APP_STATIC_WEB__) {
        throw new Error(t('studio.movieExport.webMixWavOnly'));
      }
      const resp = await fetch('/api/studio/audio?format=' + ext, {
        method: 'POST',
        body: wav,
        signal: controller.signal,
      });
      if (!resp.ok) {
        const err = await resp.json().catch(() => ({})) as { hint?: string };
        throw new Error(err.hint || t('studio.movieExport.mixFfmpegFailed'));
      }
      blob = await resp.blob();
    }
    const suffix = exportRange ? `-${rangeStartSec.value.toFixed(1)}s_${rangeEndSec.value.toFixed(1)}s` : '';
    triggerDownload(blob, `${project.name || project.id}-${t('studio.movieExport.mixFileSuffix')}${suffix}.${ext}`);
    message.value = skipClipIds.size
      ? t('studio.movieExport.exportedMixSkipped', { fmt: ext.toUpperCase(), count: skipClipIds.size })
      : t('studio.movieExport.exportedMix', { fmt: ext.toUpperCase() });
  } catch (e) {
    if (!message.value) {
      message.value = controller?.signal.aborted ? t('studio.movieExport.cancelled') : (e instanceof Error ? e.message : t('studio.movieExport.mixFailed'));
    }
  } finally {
    controller = undefined;
    audioBusy.value = false;
  }
}
</script>

<template>
  <section class="movie-export">
    <div v-if="totalDurationSmp > 0" class="movie-preflight mono">
      <span>{{ t('studio.movieExport.duration', { sec: exportDurationSec.toFixed(2) }) }}</span>
      <span>{{ t('studio.movieExport.frames', { count: estimatedFrames }) }}</span>
      <span v-if="format === 'mp4' && detectedEncoderLabel">{{ detectedEncoderLabel }}</span>
      <span>{{ t('studio.movieExport.estSize', { size: estimatedSizeMb }) }}</span>
    </div>

    <div class="movie-range-bar">
      <div class="seg control-seg" role="group" :aria-label="t('studio.movieExport.rangeAria')">
        <button type="button" :class="{ active: rangeMode === 'full' }" :disabled="busy || audioBusy" @click="rangeMode = 'full'">{{ t('studio.movieExport.rangeFull') }}</button>
        <button type="button" :class="{ active: rangeMode === 'custom' }" :disabled="busy || audioBusy" @click="rangeMode = 'custom'">{{ t('studio.movieExport.rangeCustom') }}</button>
      </div>
      <div v-if="rangeMode === 'custom'" class="movie-range-inputs">
        <label>{{ t('studio.movieExport.inSec') }}
          <input v-model.number="rangeStartSec" type="number" class="inp mono" min="0" :max="totalDurationSec" step="0.1" :disabled="busy || audioBusy" />
        </label>
        <button type="button" class="btn xs" :disabled="busy || audioBusy" :title="t('studio.movieExport.setInPlayheadTitle')" @click="setRangeFromPlayhead('start')">{{ t('studio.movieExport.fromPlayhead') }}</button>
        <label>{{ t('studio.movieExport.outSec') }}
          <input v-model.number="rangeEndSec" type="number" class="inp mono" min="0" :max="totalDurationSec" step="0.1" :disabled="busy || audioBusy" />
        </label>
        <button type="button" class="btn xs" :disabled="busy || audioBusy" :title="t('studio.movieExport.setOutPlayheadTitle')" @click="setRangeFromPlayhead('end')">{{ t('studio.movieExport.fromPlayhead') }}</button>
      </div>
    </div>

    <div v-if="audioIssues.length" class="movie-missing" role="status">
      <IconSvg name="warn" :size="14" />
      <span class="movie-missing-text">{{ t('studio.movieExport.missingAudioSummary', { count: audioIssues.length, labels: audioIssueLabels }) }}</span>
      <label class="movie-missing-skip">
        <input v-model="skipMissingAudio" type="checkbox" :disabled="busy || audioBusy" />
        <span>{{ t('studio.movieExport.skipMissingAudio') }}</span>
      </label>
    </div>

    <div class="movie-options">
      <div class="movie-opt-field">
        <span class="movie-opt-label">{{ t('studio.movieExport.videoFormat') }}</span>
        <CustomSelect
          :model-value="format"
          :options="VIDEO_FORMAT_OPTIONS"
          :disabled="busy || audioBusy"
          size="sm"
          :aria-label="t('studio.movieExport.videoFormat')"
          @update:model-value="selectFormat"
        />
      </div>
      <div v-if="format === 'mp4'" class="movie-opt-field">
        <span class="movie-opt-label">{{ t('studio.movieExport.fps') }}</span>
        <CustomSelect
          :model-value="fps"
          :options="FPS_OPTIONS"
          :disabled="busy || audioBusy"
          size="sm"
          :aria-label="t('studio.movieExport.fpsAria')"
          @update:model-value="v => { fps = (Number(v) === 30 ? 30 : 60); }"
        />
      </div>
    </div>
    <button type="button" :disabled="busy || audioBusy || !!limit" class="movie-action" @click="save">
      <span class="mono">{{ format.toUpperCase() }}</span>
      <span>
        <strong>{{ t('studio.movieExport.exportVideoTitle') }}</strong>
        <small>{{ limit || (format === 'mp4' ? (isStaticWeb ? t('studio.movieExport.descMp4Web') : t('studio.movieExport.descMp4Desktop')) : t('studio.movieExport.descWebm')) }}</small>
      </span>
      <IconSvg name="download" :size="14" />
    </button>

    <div class="movie-mix-section">
      <div class="movie-options">
        <div class="movie-opt-field">
          <span class="movie-opt-label">{{ t('studio.movieExport.mixFormat') }}</span>
          <CustomSelect
            :model-value="audioFormat"
            :options="AUDIO_FORMAT_OPTIONS"
            :disabled="busy || audioBusy"
            size="sm"
            :aria-label="t('studio.movieExport.mixFormatAria')"
            @update:model-value="v => { audioFormat = v as 'wav' | 'flac' | 'mp3' | 'm4a'; }"
          />
        </div>
      </div>
      <button type="button" :disabled="busy || audioBusy || !!audioMixLimit" class="movie-action" @click="saveSequenceAudioMix">
        <span class="mono">{{ audioFormat.toUpperCase() }}</span>
        <span>
          <strong>{{ t('studio.movieExport.exportMixTitle') }}</strong>
          <small>{{ audioMixLimit || t('studio.movieExport.exportMixDesc') }}</small>
        </span>
        <IconSvg name="volume" :size="14" />
      </button>
    </div>

    <div v-if="busy || audioBusy" class="movie-progress">
      <progress v-if="busy" max="100" :value="percent" />
      <span>{{ audioBusy ? t('studio.movieExport.renderingMix') : preparingAudio ? t('studio.movieExport.preparingAudio') : (encoderLabel ? encoderLabel + ' · ' : '') + percent + '%' }}</span>
      <button type="button" class="btn xs" @click="cancel()">{{ t('studio.movieExport.cancel') }}</button>
    </div>
    <small v-if="message" role="status">{{ message }}</small>
  </section>
</template>

<style scoped>
.movie-export { display: grid; gap: 6px; }
.movie-preflight {
  display: flex;
  flex-wrap: wrap;
  gap: 6px 12px;
  padding: 6px 8px;
  border-radius: var(--r-ctrl);
  border: 1px solid var(--border);
  background: color-mix(in srgb, var(--app) 65%, transparent);
  color: var(--muted);
  font-size: 0.833333rem;
}
.movie-range-bar { display: grid; gap: 6px; padding-top: 2px; }
.movie-range-inputs { display: flex; flex-wrap: wrap; align-items: center; gap: 6px; }
.movie-range-inputs label { display: inline-flex; align-items: center; gap: 4px; font-size: 0.875rem; color: var(--muted); }
.movie-range-inputs input { width: 68px; box-sizing: border-box; }
.movie-missing {
  display: grid;
  grid-template-columns: 16px 1fr;
  gap: 4px 8px;
  align-items: start;
  padding: 6px 8px;
  border-radius: var(--r-ctrl);
  border: 1px solid color-mix(in srgb, var(--warning) 45%, var(--border));
  background: color-mix(in srgb, var(--warning) 8%, transparent);
  color: var(--warning);
  font-size: 0.875rem;
  line-height: 1.5;
}
.movie-missing-text { color: var(--text); }
.movie-missing-skip {
  grid-column: 2;
  display: inline-flex;
  align-items: center;
  gap: 6px;
  color: var(--text);
  cursor: pointer;
}
.movie-missing-skip input { accent-color: var(--accent); margin: 0; }
.movie-options { display: flex; gap: 10px; padding: 4px 0 2px; align-items: end; flex-wrap: wrap; }
.movie-opt-field { display: flex; align-items: center; gap: 6px; }
.movie-opt-label { font-size: 0.916667rem; color: var(--muted); white-space: nowrap; }
.movie-mix-section { display: grid; gap: 6px; padding-top: 6px; border-top: 1px solid var(--border); }
.movie-action {
  width: 100%;
  display: grid;
  grid-template-columns: 75px 1fr 16px;
  align-items: center;
  gap: 12px;
  padding: 10px;
  border: 1px solid var(--border);
  border-radius: var(--r-ctrl);
  background: var(--ctrl-bg);
  color: var(--text);
  text-align: left;
  cursor: pointer;
}
.movie-action:hover:enabled { border-color: var(--accent); background: var(--selected); }
.movie-action:disabled { opacity: 0.52; cursor: not-allowed; }
.movie-action .mono { font-size: 0.916667rem; color: var(--accent); }
.movie-export small { display: block; font-size: 0.916667rem; color: var(--muted); line-height: 1.55; }
.movie-progress { display: flex; align-items: center; gap: 8px; padding: 6px 0; }
.movie-progress progress { flex: 1; accent-color: var(--accent); }
</style>
