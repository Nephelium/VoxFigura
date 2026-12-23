<script setup lang="ts">
import { nextTick, ref } from 'vue';
import IconSvg from './IconSvg.vue';
import SpeakerReferenceSelect from './SpeakerReferenceSelect.vue';
import { AUDIO_FILE_ACCEPT } from '@/data/audio-decode';
import {
  isBuiltinSpeakerReferenceId, renameSpeakerReference, speakerReferenceAudio, speakerReferenceBusy,
  speakerReferenceId, speakerReferenceName, speakerReferenceSupportsCustom, uploadSpeakerReference,
} from '@/data/synthesis-speaker';
import { t } from '@/i18n';
import { useWorkbenchStore } from '@/stores/workbench';

const store = useWorkbenchStore();
const fileInput = ref<HTMLInputElement>();
const nameInput = ref<HTMLInputElement>();
const uploading = ref(false);
const renaming = ref(false);
const name = ref('');

async function upload(event: Event) {
  const input = event.target as HTMLInputElement;
  const file = input.files?.[0];
  input.value = '';
  if (!file) return;
  uploading.value = true;
  try {
    const result = await uploadSpeakerReference(file);
    if (!result) return;
    const msg = result.extracted
      ? (result.medianF0Hz !== null
        ? t('speakerRef.savedExtractedWithF0', { name: result.name, f0: Math.round(result.medianF0Hz) })
        : t('speakerRef.savedExtracted', { name: result.name }))
      : t('speakerRef.savedPending', { name: result.name });
    store.pushToast(msg, result.extracted ? 'success' : 'warning', 3500);
  } catch (error) {
    store.pushToast(error instanceof Error ? error.message : t('speakerRef.saveFailed'), 'warning');
  } finally { uploading.value = false; }
}

async function startRename() {
  name.value = speakerReferenceName.value;
  renaming.value = true;
  await nextTick();
  nameInput.value?.select();
}

async function saveName() {
  if (!name.value.trim()) return;
  try {
    await renameSpeakerReference(name.value);
    renaming.value = false;
  } catch { store.pushToast(t('speakerRef.renameFailed'), 'warning'); }
}
</script>

<template>
  <div class="speaker-reference-controls">
    <div v-if="!renaming" class="speaker-reference-actions">
      <SpeakerReferenceSelect class="reference-select" />
      <template v-if="speakerReferenceSupportsCustom">
        <input ref="fileInput" type="file" :accept="AUDIO_FILE_ACCEPT" hidden @change="upload" />
        <button type="button" class="btn sm primary" :disabled="speakerReferenceBusy" @click="fileInput?.click()">
          <IconSvg name="upload" :size="13" />{{ uploading ? t('speakerRef.uploading') : t('speakerRef.uploadWav') }}
        </button>
        <button
          v-if="speakerReferenceAudio && !isBuiltinSpeakerReferenceId(speakerReferenceId)"
          type="button"
          class="btn sm icon-only"
          :disabled="speakerReferenceBusy"
          :title="t('speakerRef.renameTitle')"
          :aria-label="t('speakerRef.renameTitle')"
          @click="startRename"
        >
          <IconSvg name="type" :size="13" />
        </button>
      </template>
    </div>
    <form v-else class="speaker-reference-actions" @submit.prevent="saveName" @keydown.esc.stop.prevent="renaming = false">
      <input ref="nameInput" v-model="name" class="inp reference-name" :aria-label="t('speakerRef.nameAria')" required />
      <button type="submit" class="btn sm primary" :disabled="speakerReferenceBusy || !name.trim()">{{ t('common.save') }}</button>
      <button type="button" class="btn sm" :disabled="speakerReferenceBusy" @click="renaming = false">{{ t('common.cancel') }}</button>
    </form>
  </div>
</template>

<style scoped>
.speaker-reference-controls { display: grid; gap: 6px; min-width: 0; width: 100%; }
.speaker-reference-actions { display: flex; align-items: center; flex-wrap: wrap; gap: 6px; width: 100%; min-width: 0; }
.speaker-reference-actions > .btn { white-space: nowrap; flex: none; }
.reference-select { flex: 1 1 112px; min-width: 96px; max-width: 100%; }
.reference-name { flex: 1 1 112px; min-width: 96px; max-width: 100%; height: var(--control-height-sm); }
</style>
