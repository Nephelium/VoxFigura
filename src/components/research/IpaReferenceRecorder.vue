<script setup lang="ts">
import { onBeforeUnmount, ref } from 'vue';
import { SAMPLE_RATE_HZ } from '@vocalcut/core';
import { encodeWavFromAudioBuffer } from '@/components/modals/download';
import { t } from '@/i18n';

const props = defineProps<{
  setId: string;
  referenceId: string;
  hasReplacement: boolean;
  ready: boolean;
  save: (setId: string, referenceId: string, file?: Blob) => Promise<void>;
}>();
const emit = defineEmits<{ start: [] }>();
const busy = ref(false);
const recording = ref(false);
const message = ref('');
const previewUrl = ref('');
let recorder: MediaRecorder | undefined;
let draft: Blob | undefined;
let disposed = false;

function discardDraft() {
  if (previewUrl.value) URL.revokeObjectURL(previewUrl.value);
  previewUrl.value = '';
  draft = undefined;
}

function releaseMic(mic: MediaRecorder) {
  mic.stream.getTracks().forEach(track => track.stop());
  if (recorder === mic) recorder = undefined;
  recording.value = false;
}

async function toggleRecording() {
  if (recorder?.state === 'recording') {
    busy.value = true;
    recorder.stop();
    return;
  }
  if (busy.value || !props.ready) return;
  busy.value = true;
  message.value = '';
  let stream: MediaStream | undefined;
  try {
    stream = await navigator.mediaDevices.getUserMedia({
      audio: { channelCount: 1, noiseSuppression: false, echoCancellation: false, autoGainControl: false },
    });
    if (disposed) {
      stream.getTracks().forEach(track => track.stop());
      return;
    }
    const mic = new MediaRecorder(stream);
    const chunks: Blob[] = [];
    recorder = mic;
    mic.ondataavailable = event => {
      if (event.data.size) chunks.push(event.data);
    };
    mic.onerror = () => {
      mic.onstop = null;
      releaseMic(mic);
      busy.value = false;
      message.value = t('research.ipa.rec.interrupted');
    };
    mic.onstop = async () => {
      releaseMic(mic);
      busy.value = true;
      try {
        const bytes = await new Blob(chunks, { type: mic.mimeType }).arrayBuffer();
        const audio = await new OfflineAudioContext(1, 1, SAMPLE_RATE_HZ).decodeAudioData(bytes);
        if (!disposed) {
          discardDraft();
          draft = encodeWavFromAudioBuffer(audio);
          previewUrl.value = URL.createObjectURL(draft);
        }
      } catch {
        if (!disposed) message.value = t('research.ipa.rec.readFailed');
      } finally {
        busy.value = false;
      }
    };
    emit('start');
    mic.start();
    recording.value = true;
    busy.value = false;
  } catch {
    stream?.getTracks().forEach(track => track.stop());
    recorder = undefined;
    busy.value = false;
    if (!disposed) message.value = t('research.ipa.rec.micDenied');
  }
}

async function commit(file?: Blob) {
  if (busy.value || recording.value) return;
  busy.value = true;
  message.value = '';
  try {
    await props.save(props.setId, props.referenceId, file);
    if (!disposed) {
      discardDraft();
      message.value = file ? t('research.ipa.rec.saved') : t('research.ipa.rec.restored');
    }
  } catch {
    if (!disposed) message.value = t('research.ipa.rec.storageErr');
  } finally {
    busy.value = false;
  }
}

onBeforeUnmount(() => {
  disposed = true;
  if (recorder) {
    const mic = recorder;
    mic.onstop = null;
    mic.onerror = null;
    if (mic.state !== 'inactive') mic.stop();
    releaseMic(mic);
  }
  discardDraft();
});
</script>

<template>
  <section class="personal-reference" :aria-label="t('research.ipa.rec.sectionAria')">
    <button v-if="!previewUrl" type="button" class="btn xs" :class="{ active: recording }"
      :disabled="busy || !ready" @click="toggleRecording">
      {{ recording ? t('research.ipa.rec.stop') : hasReplacement ? t('research.ipa.rec.rerecord') : t('research.ipa.rec.recordReplace') }}
    </button>
    <template v-else>
      <audio :src="previewUrl" controls preload="metadata" :aria-label="t('research.ipa.rec.previewAria')" />
      <button type="button" class="btn xs primary" :disabled="busy" @click="commit(draft)">{{ t('research.ipa.rec.useThis') }}</button>
      <button type="button" class="btn xs" :disabled="busy" @click="discardDraft">{{ t('common.cancel') }}</button>
    </template>
    <button v-if="hasReplacement && !recording && !previewUrl" type="button" class="btn xs"
      :disabled="busy || !ready" @click="commit()">{{ t('research.ipa.rec.restoreDefault') }}</button>
    <small v-if="recording || message" role="status">{{ recording ? t('research.ipa.rec.recording') : message }}</small>
  </section>
</template>

<style scoped>
.personal-reference { flex: none; display: flex; flex-wrap: wrap; align-items: center; gap: 6px; padding: 6px 11px 0; }
.personal-reference audio { width: min(260px, 100%); height: 30px; }
.personal-reference small { color: var(--muted); }
</style>
