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
    throw new Error('模型未返回有效音素区间');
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
  statusMessage.value = mode === 'cloud' ? '正在通过 DeepSeek API 识别文本…' : '正在使用本地 SenseVoice-Small 识别文本…';
  try {
    const result = await requestTranscription(file, toTranscriptionLang(lang.value), req.signal, {
      mode,
      deepSeekKey: key,
      model: store.localWhisperModel.value,
    });
    if (asrAbort !== req || props.primaryAudio?.file !== file) return;
    emit('update:modelValue', result.text);
    statusMessage.value = mode === 'cloud'
      ? 'DeepSeek API 已转写文本，可微调后点击「按原文对齐」'
      : 'SenseVoice-Small 已转写文本，可校对后按原文对齐';
  } catch (err) {
    if (asrAbort === req && props.primaryAudio?.file === file) {
      statusFailed.value = true;
      statusMessage.value = '自动识别未完成：' + (err instanceof Error ? err.message : String(err));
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
      statusMessage.value = purePhone ? '正在执行不限语种纯音素识别…' : text ? '正在按原文对齐…' : '正在自动识别音素并对齐…';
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
        ? `已使用 ${alignment.model} 完成不限语种纯音素识别，边界已同步到曲线画布`
        : text
          ? `已使用 ${alignment.model} 按原文对齐，音素边界已同步到曲线画布`
          : `已使用 ${alignment.model} 自动识别音素边界，已同步到曲线画布`;
    } else {
      const fileB = props.secondaryAudio?.file;
      if (!fileB || !props.secondaryAudio) return;
      statusMessage.value = purePhone
        ? '正在执行 A & B 不限语种纯音素识别…'
        : text
          ? '正在按原文对齐说话人 A 与 B…'
          : '正在自动识别并对齐说话人 A 与 B 音素…';
      const alignmentA = await alignRecording(props.primaryAudio.file, {
        filename: props.primaryAudio.name,
        text,
        lang: lang.value,
        alignment_mode: mode,
        compute_device: computeDevice,
      }).catch((error: Error) => { throw new Error(`说话人 A 对齐失败：${error.message}`); });
      if (gen !== alignGen) return;
      const alignmentB = await alignRecording(fileB, {
        filename: props.secondaryAudio.name,
        text,
        lang: lang.value,
        alignment_mode: mode,
        compute_device: computeDevice,
      }).catch((error: Error) => { throw new Error(`说话人 B 对齐失败：${error.message}`); });
      if (gen !== alignGen) return;
      const gridA = parseGuidedAlignment(alignmentA.textgrid);
      const gridB = parseGuidedAlignment(alignmentB.textgrid);
      emit('aligned-dual', { a: gridA, b: gridB });
      statusMessage.value = purePhone
        ? '已完成 A / B 双轨纯音素识别，可直接混合或进入弹窗微调'
        : text
          ? '已完成 A / B 双轨原文对齐，可直接按精确音素边界混合'
          : '已完成 A / B 双轨自动音素识别对齐，可直接混合或进入弹窗微调';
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
      <span class="mx-align-title">{{ mode === 'dual' ? '原文参考与小模型对齐' : '对齐参考文本（可选）' }}</span>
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
          ? '手写两段录音对应的同一句原文，或按需点击自动识别（默认不识别）'
          : '可直接手写录音文本，或按需点击自动识别（默认不识别，留空也可直接调制）'
      "
      @input="emit('update:modelValue', ($event.target as HTMLTextAreaElement).value)"
    />

    <div class="mx-align-bar">
      <CustomSelect
        v-model="lang"
        size="xs"
        :min-menu-width="160"
        aria-label="原文对齐语种"
        :options="langOptions"
        :disabled="disabled || aligning"
      />
      <button type="button" class="btn xs" :disabled="alignDisabled" @click="runAlign">
        <IconSvg name="timeline" :size="11" />
        <span>
          {{
            aligning
              ? '对齐中…'
              : isPurePhoneMode
                ? (mode === 'dual' ? '纯音素识别 A & B' : '纯音素识别')
                : modelValue.trim()
                  ? (mode === 'dual' ? '按原文对齐 A & B' : '按原文对齐')
                  : (mode === 'dual' ? '自动音素识别对齐 A & B' : '自动音素识别对齐')
          }}
        </span>
      </button>
      <button
        v-if="!deepSeekAsrKey"
        type="button"
        class="btn xs mx-link-btn"
        title="配置 DeepSeek API Key 后可在线识别文本"
        @click="openDeepSeekSettings"
      >
        配置 DeepSeek 转写
      </button>
      <span v-else class="tree-tag">DeepSeek ASR</span>
    </div>

    <p v-if="statusMessage || localAsrMessage" class="mx-align-note" :class="{ failed: statusFailed }" role="status">
      {{ statusMessage || localAsrMessage }}
    </p>
    <p v-else class="mx-align-note">
      可手写文本、点击「本地自动转文字」（SenseVoice-Small）或配置 DeepSeek API 转写，再按原文生成音素边界。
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
