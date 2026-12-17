<script setup lang="ts">
import { computed, onBeforeUnmount, ref, watch } from 'vue';
import { parseTextGrid, type TextGridDocument } from '@vocalcut/core';
import type { M27AlignmentLanguage } from '@vocalcut/model-adapters';
import { alignRecording } from './recording-alignment';
import { ALIGNMENT_LANG_OPTIONS, isPurePhoneLang, toTranscriptionLang } from './alignment-options';
import CustomSelect from '@/components/common/CustomSelect.vue';
import IconSvg from '@/components/common/IconSvg.vue';
import { isDeepSeekApiBase } from '@/data/deepseek';
import { useWorkbenchStore } from '@/stores/workbench';
import ReconstructionTranscriptionActions from './ReconstructionTranscriptionActions.vue';
import { useLocalAsrSetup } from './reconstruction-asr-setup';
import { requestTranscription } from './reconstruction-transcription';
import { cleanTextGridWordLabels } from './m27-session';
import type { MixerAudio, MixerDevice } from './voice-mixer';
import { t } from '@/i18n';

const props = withDefaults(
  defineProps<{
    mode: 'preset' | 'dual';
    primaryAudio: MixerAudio | null;
    secondaryAudio?: MixerAudio | null;
    device: MixerDevice;
    disabled?: boolean;
    modelValue: string;
    compact?: boolean;
  }>(),
  {
    secondaryAudio: null,
    disabled: false,
    compact: false,
  },
);

const emit = defineEmits<{
  'update:modelValue': [text: string];
  'aligned-single': [grid: TextGridDocument];
  'aligned-dual': [payload: { a: TextGridDocument; b: TextGridDocument }];
  busy: [active: boolean];
}>();

const store = useWorkbenchStore();
const lang = ref<M27AlignmentLanguage>('auto');
const isPurePhoneMode = computed(() => isPurePhoneLang(lang.value));
const transcribing = ref(false);
const aligning = ref(false);
const statusMessage = ref('');
const statusFailed = ref(false);
let asrAbort: AbortController | null = null;
let alignGen = 0;

const langOptions = ALIGNMENT_LANG_OPTIONS;

const deepSeekAsrKey = computed(() =>
  store.deepSeekAsrEnabled.value && isDeepSeekApiBase(store.aiToolsBaseUrl.value)
    ? store.aiToolsApiKey.value
    : '',
);

const hasAudio = computed(() => Boolean(props.primaryAudio?.file));
const canAlignDual = computed(() => Boolean(props.primaryAudio?.file && props.secondaryAudio?.file));
const transcribingMode = ref<'local' | 'cloud' | null>(null);
const localAsr = useLocalAsrSetup(
  computed(() => hasAudio.value),
  store.localWhisperModel,
  store.setLocalWhisperModel,
);
const { status: localAsrStatus, message: localAsrMessage, pendingModel: localAsrPending } = localAsr;

const actionBlocked = computed(() => props.disabled || transcribing.value || aligning.value || !hasAudio.value);
const alignDisabled = computed(
  () =>
    actionBlocked.value ||
    (props.mode === 'dual' && !canAlignDual.value),
);

watch([transcribing, aligning], ([t, a]) => emit('busy', t || a));
watch(deepSeekAsrKey, () => {
  if (transcribing.value && transcribingMode.value === 'cloud') cancelTranscription();
});

function cancelTranscription() {
  asrAbort?.abort();
  asrAbort = null;
  transcribing.value = false;
  transcribingMode.value = null;
}

function parseGuidedAlignment(textgrid: string): TextGridDocument {
  const parsed = parseTextGrid(textgrid);
  if (
    !parsed.ok ||
    !parsed.value.tiers.some(
      (tier) =>
        tier.kind === 'IntervalTier' &&
        /phone|音素/i.test(tier.name) &&
        tier.intervals.some((interval) => interval.text.trim()),
    )
  ) {
    throw new Error(t('research.mixer.align.errNoPhones'));
  }
  return cleanTextGridWordLabels(parsed.value);
}

async function runTranscribe(mode: 'local' | 'cloud' = 'local') {
  const file = props.primaryAudio?.file;
  if (!file || actionBlocked.value) return;
  const key = mode === 'cloud' ? deepSeekAsrKey.value : '';
  cancelTranscription();
  const req = new AbortController();
  asrAbort = req;
  transcribing.value = true;
  transcribingMode.value = mode;
  statusFailed.value = false;
  statusMessage.value = mode === 'cloud' ? t('research.mixer.align.asrCloud') : t('research.mixer.align.asrLocal');
  try {
    const result = await requestTranscription(file, toTranscriptionLang(lang.value), req.signal, {
      mode,
      deepSeekKey: key,
      model: store.localWhisperModel.value,
    });
    if (asrAbort !== req || props.primaryAudio?.file !== file) return;
    emit('update:modelValue', result.text);
    statusMessage.value = mode === 'cloud'
      ? t('research.mixer.align.asrCloudDone')
      : t('research.mixer.align.asrLocalDone');
  } catch (err) {
    if (asrAbort === req && props.primaryAudio?.file === file) {
      statusFailed.value = true;
      statusMessage.value = t('research.mixer.align.asrFailed', { err: err instanceof Error ? err.message : String(err) });
      if (mode === 'local') void localAsr.refresh();
    }
  } finally {
    if (asrAbort === req) cancelTranscription();
  }
}

async function runAlign() {
  const purePhone = isPurePhoneMode.value;
  const text = purePhone ? '' : props.modelValue.trim();
  if (alignDisabled.value || !props.primaryAudio?.file) return;
  const gen = ++alignGen;
  aligning.value = true;
  statusFailed.value = false;
  const computeDevice = props.device === 'cuda' ? 'cuda' : 'wasm-cpu';
  const mode = purePhone || !text ? 'blind' : 'guided';

  try {
    if (props.mode === 'preset') {
      statusMessage.value = purePhone
        ? t('research.mixer.align.runPure')
        : text
          ? t('research.mixer.align.runGuided')
          : t('research.mixer.align.runBlind');
      const alignment = await alignRecording(props.primaryAudio.file, {
        filename: props.primaryAudio.name,
        text,
        lang: lang.value,
        alignment_mode: mode,
        compute_device: computeDevice,
      });
      if (gen !== alignGen) return;
      const grid = parseGuidedAlignment(alignment.textgrid);
      emit('aligned-single', grid);
      statusMessage.value = purePhone
        ? t('research.mixer.align.donePure', { model: alignment.model })
        : text
          ? t('research.mixer.align.doneGuided', { model: alignment.model })
          : t('research.mixer.align.doneBlind', { model: alignment.model });
    } else {
      const fileB = props.secondaryAudio?.file;
      if (!fileB || !props.secondaryAudio) return;
      statusMessage.value = purePhone
        ? t('research.mixer.align.runDualPure')
        : text
          ? t('research.mixer.align.runDualGuided')
          : t('research.mixer.align.runDualBlind');
      const alignmentA = await alignRecording(props.primaryAudio.file, {
        filename: props.primaryAudio.name,
        text,
        lang: lang.value,
        alignment_mode: mode,
        compute_device: computeDevice,
      }).catch((error: Error) => { throw new Error(t('research.mixer.align.errA', { err: error.message })); });
      if (gen !== alignGen) return;
      const alignmentB = await alignRecording(fileB, {
        filename: props.secondaryAudio.name,
        text,
        lang: lang.value,
        alignment_mode: mode,
        compute_device: computeDevice,
      }).catch((error: Error) => { throw new Error(t('research.mixer.align.errB', { err: error.message })); });
      if (gen !== alignGen) return;
      const gridA = parseGuidedAlignment(alignmentA.textgrid);
      const gridB = parseGuidedAlignment(alignmentB.textgrid);
      emit('aligned-dual', { a: gridA, b: gridB });
      statusMessage.value = purePhone
        ? t('research.mixer.align.doneDualPure')
        : text
          ? t('research.mixer.align.doneDualGuided')
          : t('research.mixer.align.doneDualBlind');
    }
  } catch (err) {
    if (gen === alignGen) {
      statusFailed.value = true;
      statusMessage.value = err instanceof Error ? err.message : String(err);
    }
  } finally {
    if (gen === alignGen) aligning.value = false;
  }
}

function openDeepSeekSettings() {
  store.aiDrawerOpen.value = true;
  window.dispatchEvent(new CustomEvent('vocalcut:ai-config'));
}

onBeforeUnmount(() => {
  alignGen++;
  cancelTranscription();
});
</script>

<template>
  <div class="mx-align-box" :class="{ compact }">
    <div class="mx-align-top">
      <span class="mx-align-title">{{ mode === 'dual' ? t('research.mixer.align.titleDual') : t('research.mixer.align.titlePreset') }}</span>
      <ReconstructionTranscriptionActions
        :cloud="!!deepSeekAsrKey"
        :blocked="actionBlocked"
        :transcribing="transcribing"
        :transcribing-mode="transcribingMode"
        :install="localAsrStatus"
        :install-message="localAsrMessage"
        :pending-model="localAsrPending"
        @transcribe="runTranscribe"
        @choose="localAsr.choose"
        @remove="localAsr.remove"
        @refresh="localAsr.refresh"
      />
    </div>

    <textarea
      :value="modelValue"
      class="inp mx-align-textarea"
      maxlength="4000"
      :rows="compact ? 2 : 2"
      :disabled="disabled || aligning"
      :placeholder="
        mode === 'dual'
          ? t('research.mixer.align.phDual')
          : t('research.mixer.align.phPreset')
      "
      @input="emit('update:modelValue', ($event.target as HTMLTextAreaElement).value)"
    />

    <div class="mx-align-bar">
      <CustomSelect
        v-model="lang"
        size="xs"
        :min-menu-width="160"
        :aria-label="t('research.mixer.align.langAria')"
        :options="langOptions"
        :disabled="disabled || aligning"
      />
      <button type="button" class="btn xs" :disabled="alignDisabled" @click="runAlign">
        <IconSvg name="timeline" :size="11" />
        <span>
          {{
            aligning
              ? t('research.mixer.align.aligning')
              : isPurePhoneMode
                ? (mode === 'dual' ? t('research.mixer.align.btnPureDual') : t('research.mixer.align.btnPure'))
                : modelValue.trim()
                  ? (mode === 'dual' ? t('research.mixer.align.btnGuidedDual') : t('research.mixer.align.btnGuided'))
                  : (mode === 'dual' ? t('research.mixer.align.btnBlindDual') : t('research.mixer.align.btnBlind'))
          }}
        </span>
      </button>
      <button
        v-if="!deepSeekAsrKey"
        type="button"
        class="btn xs mx-link-btn"
        :title="t('research.mixer.align.deepseekTitle')"
        @click="openDeepSeekSettings"
      >
        {{ t('research.mixer.align.deepseekBtn') }}
      </button>
      <span v-else class="tree-tag">DeepSeek ASR</span>
    </div>

    <p v-if="statusMessage || localAsrMessage" class="mx-align-note" :class="{ failed: statusFailed }" role="status">
      {{ statusMessage || localAsrMessage }}
    </p>
    <p v-else class="mx-align-note">
      {{ t('research.mixer.align.footerNote') }}
    </p>
  </div>
</template>

<style scoped>
.mx-align-box {
  display: flex;
  flex-direction: column;
  gap: 6px;
  min-width: 0;
}

.mx-align-top {
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: 6px;
}

.mx-align-title {
  font-size: 0.9rem;
  font-weight: 600;
  color: var(--text);
}

.mx-align-textarea {
  width: 100%;
  min-height: 44px;
  font-size: 0.916667rem;
  line-height: 1.45;
  resize: vertical;
}

.mx-align-bar {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 6px;
}

.mx-align-bar :deep(.vc-sel) {
  min-width: 108px;
}

.mx-link-btn {
  margin-left: auto;
  color: var(--accent);
}

.mx-align-note {
  margin: 0;
  font-size: 0.82rem;
  line-height: 1.45;
  color: var(--muted);
}

.mx-align-note.failed {
  color: var(--danger);
}

.mx-align-note code {
  font-family: var(--font-mono);
  font-size: 0.8rem;
}
</style>
