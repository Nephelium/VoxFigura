<script setup lang="ts">
import { computed, onBeforeUnmount, ref, watch } from 'vue';
import { ipaReferenceUrl, referenceTarget, type IpaReference } from '@/data/ipa-reference-library';
import { normalizeAudioFile, synthesisGainMode } from '@/data/voice-renderer';
import { triggerDownload } from '@/components/modals/download';
import { t } from '@/i18n';

const props = defineProps<{ current?: IpaReference | null; personal?: Blob; count: number; canReconstruct: boolean }>();
const video = ref(false);
const currentBusy = ref(false);
const currentMessage = ref('');
const libraryMessage = ref('');
const status = ref<'idle' | 'building' | 'ready' | 'failed'>('idle');
const libraryBusy = ref(false);
const progress = ref('');
const libraryUrl = '/api/models/ipa-references/library-bundle';
const variant = computed(() => '?video=' + Number(video.value) + '&audio_gain=' + encodeURIComponent(synthesisGainMode.value));
let revision = 0;
let timer: ReturnType<typeof setTimeout> | undefined;
let downloadAbort: AbortController | null = null;

watch([() => props.current?.id, () => props.personal], () => { currentMessage.value = ''; });
async function downloadCurrent() {
  const entry = props.current;
  if (!entry?.exists || currentBusy.value) return;
  if (props.personal) {
    currentBusy.value = true;
    try {
      const personalName = entry.id + t('research.ipa.dl.personalSuffix');
      const file = await normalizeAudioFile(props.personal, personalName);
      triggerDownload(file, personalName);
    } finally {
      currentBusy.value = false;
    }
    return;
  }
  const movie = !__APP_STATIC_WEB__ && video.value && entry.has_glottis;
  currentBusy.value = true;
  currentMessage.value = __APP_STATIC_WEB__
    ? t('research.ipa.dl.downloadingAudio')
    : movie
      ? t('research.ipa.dl.buildingVideo')
      : t('research.ipa.dl.packingCurrent');
  downloadAbort?.abort();
  const controller = new AbortController();
  downloadAbort = controller;
  const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(180_000)]);
  try {
    if (__APP_STATIC_WEB__) {
      const response = await fetch(ipaReferenceUrl(entry.id, 'audio', synthesisGainMode.value), { signal });
      if (!response.ok) throw new Error(t('research.ipa.dl.errAudioFailed'));
      triggerDownload(await response.blob(), entry.id + '-IPA.mp3');
      if (entry.id === props.current?.id) currentMessage.value = t('research.ipa.dl.startedMp3');
      return;
    }
    const response = await fetch(ipaReferenceUrl(entry.id, movie ? 'bundle-video' : 'bundle', synthesisGainMode.value), { signal });
    if (!response.ok) throw new Error((await response.json().catch(() => null))?.hint || t('research.ipa.dl.errPackCurrent'));
    triggerDownload(await response.blob(), entry.id + '-IPA.zip');
    if (entry.id === props.current?.id) currentMessage.value = t('research.ipa.dl.startedCurrent');
  } catch (error) {
    if (!controller.signal.aborted && entry.id === props.current?.id) {
      currentMessage.value = error instanceof Error ? error.message : t('research.ipa.dl.errIncomplete');
    }
  } finally {
    if (downloadAbort === controller) {
      downloadAbort = null;
      currentBusy.value = false;
    }
  }
}

async function libraryRequest(start: boolean, version: number) {
  clearTimeout(timer);
  if (__APP_STATIC_WEB__) {
    status.value = 'idle';
    libraryBusy.value = false;
    if (start) libraryMessage.value = t('research.ipa.dl.staticWebNoBundle');
    return;
  }
  const reportError = start || status.value === 'building';
  libraryBusy.value = true;
  try {
    const response = await fetch(libraryUrl + (start ? '' : variant.value), {
      method: start ? 'POST' : 'GET',
      ...(start ? {
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ include_video: video.value, audio_gain: synthesisGainMode.value }),
      } : {}),
      cache: 'no-store', signal: AbortSignal.timeout(15000),
    });
    const result = await response.json();
    if (version !== revision) return;
    if (!response.ok || !result.ok) throw new Error(result.hint || t('research.ipa.dl.errBundleUnavailable'));
    status.value = result.state;
    progress.value = result.finished + ' / ' + result.total;
    libraryMessage.value = result.state === 'failed' ? result.hint || t('research.ipa.dl.errBundleFailed') : '';
    if (result.state === 'building') timer = setTimeout(() => void libraryRequest(false, version), 1800);
  } catch (error) {
    if (version !== revision) return;
    status.value = 'idle';
    if (reportError) libraryMessage.value = error instanceof Error ? error.message : t('research.ipa.dl.errCheckEngine');
  } finally {
    if (version === revision) libraryBusy.value = false;
  }
}
watch([video, synthesisGainMode], () => {
  status.value = 'idle';
  libraryMessage.value = '';
  void libraryRequest(false, ++revision);
}, { immediate: true });
onBeforeUnmount(() => { revision++; clearTimeout(timer); downloadAbort?.abort(); downloadAbort = null; });
</script>

<template>
  <section class="ipa-downloads" :aria-label="t('research.ipa.dl.sectionAria')">
    <div class="download-actions">
      <button class="btn xs" type="button" :disabled="!current?.exists || currentBusy" @click="downloadCurrent">
        {{ personal ? t('research.ipa.dl.btnPersonal') : t('research.ipa.dl.btnCurrent') }}<span v-if="current?.exists"> [{{ referenceTarget(current) }}]</span>
      </button>
      <a v-if="status === 'ready'" class="btn xs" :href="libraryUrl + '/download' + variant"
         :download="video ? t('research.ipa.dl.zipWithVideo') : t('research.ipa.dl.zipAudioOnly')">{{ t('research.ipa.dl.btnDownloadAll') }}</a>
      <button v-else type="button" class="btn xs" :disabled="libraryBusy || status === 'building'" @click="libraryRequest(true, revision)">
        {{ status === 'building' ? t('research.ipa.dl.packingProgress', { progress }) : t('research.ipa.dl.btnPackAll') }}
      </button>
      <label :title="t('research.ipa.dl.videoTitle')"><input v-model="video" type="checkbox" />{{ t('research.ipa.dl.videoLabel') }}</label>
    </div>
    <small v-if="currentMessage || libraryMessage" role="status" :title="[currentMessage, libraryMessage].filter(Boolean).join(' · ')">
      {{ [currentMessage, libraryMessage].filter(Boolean).join(' · ') }}
    </small>
    <small v-else-if="status === 'building'" role="status">{{ t('research.ipa.dl.buildingHint') }}</small>
    <small v-else>
      <template v-if="current?.exists && !personal">{{ t('research.ipa.dl.metaCurrentPrefix') }}{{ current.has_textgrid ? t('research.ipa.dl.metaTextGrid') : '' }}{{ canReconstruct ? t('research.ipa.dl.metaRecon') : current.voqs && current.has_glottis ? t('research.ipa.dl.metaGlottis') : '' }} · </template>{{ t('research.ipa.dl.metaTotal', { count: count ? ` ${count}` : '' }) }}
    </small>
  </section>
</template>

<style scoped>
.ipa-downloads { flex:none; display:grid; grid-template-columns:minmax(0, 1fr); gap:3px; padding:5px 10px; border-top:1px solid var(--border); }
.download-actions { display:flex; align-items:center; flex-wrap:wrap; gap:4px 10px; }
.download-actions label { display:inline-flex; align-items:center; gap:4px; }
.download-actions a { text-decoration:none; }
.ipa-downloads small { color:var(--muted); line-height:16px; overflow:hidden; text-overflow:ellipsis; white-space:nowrap; }
</style>
