<script setup lang="ts">
import { computed, onBeforeUnmount, ref } from 'vue';
import { encodeWavFromAudioBuffer, triggerDownload } from '@/components/modals/download';
import CustomSelect, { type SelectOption } from '@/components/common/CustomSelect.vue';
import { sessionMedia } from './studio-media';
import { useI18n } from '@/i18n';

const props = defineProps<{ assetId: string; label: string }>();
const { t } = useI18n();
const FORMAT_OPTIONS = computed<ReadonlyArray<SelectOption<string>>>(() => [
  { value: 'wav', label: t('studio.audioExport.wav') },
  { value: 'flac', label: t('studio.audioExport.flac') },
  { value: 'mp3', label: t('studio.audioExport.mp3') },
  { value: 'm4a', label: t('studio.audioExport.m4a') },
]);
const format = ref(__APP_STATIC_WEB__ ? 'wav' : 'flac');
const busy = ref(false);
const message = ref('');
let op: AbortController | undefined;
onBeforeUnmount(() => op?.abort());

async function convert() {
  const { assetId, label } = props;
  const ext = format.value;
  busy.value = true;
  message.value = '';
  op = new AbortController();
  try {
    const source = sessionMedia.get(assetId)?.audio;
    if (!source) throw new Error(t('studio.audioExport.relinkAudio'));
    const pcm = encodeWavFromAudioBuffer(source);
    let media = pcm;
    if (ext !== 'wav') {
      if (__APP_STATIC_WEB__) {
        throw new Error(t('studio.audioExport.webWavOnly'));
      }
      const r = await fetch('/api/studio/audio?format=' + ext, { method: 'POST', body: pcm, signal: op.signal });
      if (!r.ok) {
        const err = await r.json().catch(() => ({})) as { hint?: string };
        throw new Error(err.hint || t('studio.audioExport.ffmpegFailed'));
      }
      media = await r.blob();
    }
    triggerDownload(media, label.replace(/\.[^.]+$/u, '') + '.' + ext);
    message.value = t('studio.audioExport.exported', { fmt: ext.toUpperCase() });
  } catch (e) {
    message.value = e instanceof Error ? e.message : t('studio.audioExport.failed');
  } finally {
    busy.value = false;
  }
}
</script>

<template>
  <section class="audio-format">
    <div class="audio-format-field">
      <span class="audio-format-label">{{ t('studio.audioExport.formatLabel') }}</span>
      <CustomSelect
        :model-value="format"
        :options="FORMAT_OPTIONS"
        :disabled="busy"
        size="sm"
        :aria-label="t('studio.audioExport.formatLabel')"
        @update:model-value="v => { format = String(v); }"
      />
    </div>
    <button type="button" class="btn sm" :disabled="busy" @click="convert">{{ busy ? t('studio.audioExport.converting') : t('studio.audioExport.convertBtn') }}</button>
    <small v-if="message" role="status">{{ message }}</small>
  </section>
</template>

<style scoped>
.audio-format { display: flex; align-items: end; gap: 6px; flex-wrap: wrap; padding: 10px 0; }
.audio-format-field { display: grid; gap: 4px; flex: 1; min-width: 140px; }
.audio-format-label { font-size: 0.916667rem; color: var(--muted); }
.audio-format small { width: 100%; color: var(--muted); }
</style>
