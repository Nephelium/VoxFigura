<script setup lang="ts">
import { computed, onMounted, ref, useId } from 'vue';
import { DEEPSEEK_API_BASE, isDeepSeekApiBase } from '@/data/deepseek';
import { hostedAiStatus, refreshHostedAiStatus } from '@/data/hosted-ai';
import { useWorkbenchStore } from '@/stores/workbench';
import { t } from '@/i18n';

const props = defineProps<{
  externalMode?: boolean;
}>();
const store = useWorkbenchStore();
const emit = defineEmits<{ saved: []; choosePreset: [url: string] }>();
const base = ref(store.aiToolsBaseUrl.value);
const model = ref(store.aiToolsModel.value);
const key = ref(store.aiToolsApiKey.value);
const deepSeekAsr = ref(store.deepSeekAsrEnabled.value);
const isDeepSeek = computed(() => isDeepSeekApiBase(base.value));
const asrHelpId = useId();
const deepSeekChatModel = 'deepseek-flash';
const errorKey = ref('');
const error = computed(() => (errorKey.value ? t(errorKey.value) : ''));
const presets = computed(() => [
  { id: 'deepseek', name: 'DeepSeek', url: DEEPSEEK_API_BASE },
  { id: 'openai', name: 'OpenAI', url: 'https://api.openai.com/v1' },
  { id: 'custom', name: t('common.custom'), url: '' },
]);

const hostedFreeReady = computed(() =>
  !store.aiToolsApiKey.value.trim() && hostedAiStatus.value.available && hostedAiStatus.value.remaining > 0,
);
const hostedFreeExhausted = computed(() =>
  !store.aiToolsApiKey.value.trim() && hostedAiStatus.value.available && hostedAiStatus.value.remaining <= 0,
);

onMounted(() => {
  void refreshHostedAiStatus();
});

function choose(baseUrl: string) {
  emit('choosePreset', baseUrl);
  if (base.value === baseUrl) return;
  base.value = baseUrl;
  key.value = '';
  model.value = baseUrl === DEEPSEEK_API_BASE ? deepSeekChatModel : '';
  errorKey.value = '';
}

function save() {
  try {
    const endpoint = new URL(base.value.trim());
    const local = ['localhost', '127.0.0.1', '[::1]'].includes(endpoint.hostname);
    if (!(endpoint.protocol === 'https:' || local && endpoint.protocol === 'http:') ||
      endpoint.username || endpoint.password || endpoint.search || endpoint.hash) throw new Error();
  } catch {
    errorKey.value = 'ai.connection.errInvalidUrl';
    return;
  }
  const modelId = model.value.trim() || (isDeepSeek.value ? deepSeekChatModel : '');
  if (!modelId || !key.value.trim()) {
    errorKey.value = 'ai.connection.errMissingFields';
    return;
  }
  model.value = modelId;
  store.setAiToolsCredentials(base.value, key.value, modelId, deepSeekAsr.value);
  errorKey.value = '';
  store.pushToast(t('ai.connection.savedToast'), 'success');
  emit('saved');
}

function forget() {
  key.value = '';
  store.setAiToolsCredentials(store.aiToolsBaseUrl.value, '', store.aiToolsModel.value);
  store.pushToast(t('ai.connection.clearedToast'), 'info');
}
</script>

<template>
  <div class="model-config-wrap">
    <div class="config-presets seg" :aria-label="t('ai.connection.providersLabel')">
      <button
        v-for="item in presets.slice(0, 2)"
        :key="item.id"
        type="button"
        :class="{ active: !props.externalMode && base === item.url }"
        @click="choose(item.url)"
      >
        {{ item.name }}
      </button>
      <slot name="before-custom" />
      <button
        type="button"
        :class="{ active: !props.externalMode && !presets.some(p => p.url && p.url === base) }"
        @click="choose(presets[2].url)"
      >
        {{ presets[2].name }}
      </button>
    </div>
    <slot v-if="props.externalMode" name="external-panel" />
    <form v-else class="model-config" @submit.prevent="save">
      <p v-if="hostedFreeReady" class="hosted-free-banner" role="status">
        {{ t('ai.connection.hostedReady', {
          provider: hostedAiStatus.providerName,
          model: hostedAiStatus.model,
          remaining: hostedAiStatus.remaining,
          limit: hostedAiStatus.limit,
        }) }}
      </p>
      <p v-else-if="hostedFreeExhausted" class="hosted-free-banner is-exhausted" role="status">
        {{ t('ai.connection.hostedExhausted', { limit: hostedAiStatus.limit }) }}
      </p>
      <label>{{ t('ai.connection.baseUrl') }} <input v-model="base" class="inp mono" type="url" autocomplete="off" required placeholder="https://…/v1" @input="key = ''" /></label>
      <label>{{ t('ai.connection.modelId') }} <input v-model="model" class="inp mono" autocomplete="off" :required="!isDeepSeek" :placeholder="isDeepSeek ? deepSeekChatModel : t('ai.connection.modelPlaceholder')" /></label>
      <label>{{ t('ai.connection.apiKey') }} <input v-model="key" class="inp mono" type="password" autocomplete="off" spellcheck="false" required :placeholder="t('ai.connection.apiKeyPlaceholder')" /></label>
      <label class="asr-option">
        <input v-model="deepSeekAsr" type="checkbox" :disabled="!isDeepSeek" :aria-describedby="asrHelpId" />
        {{ t('ai.connection.deepseekAsr') }}
      </label>
      <p :id="asrHelpId">{{ isDeepSeek ? t('ai.connection.deepseekAsrHint') : t('ai.connection.deepseekAsrDisabledHint') }}</p>
      <p>{{ t('ai.connection.compatNote') }}</p>
      <p v-if="error" class="config-error" role="alert">{{ error }}</p>
      <div class="config-actions">
        <button class="btn primary sm" type="submit">{{ t('ai.connection.save') }}</button>
        <button v-if="store.aiToolsApiKey.value" class="btn sm" type="button" @click="forget">{{ t('ai.connection.clearKey') }}</button>
      </div>
    </form>
  </div>
</template>
<style scoped>
.model-config-wrap { display:grid; gap:12px; width:100%; max-width:480px; color:var(--text); }
.model-config { display:grid; gap:12px; width:100%; color:var(--text); }
.config-presets { justify-self:start; }
.model-config label { display:grid; gap:5px; font-weight:600; font-size:0.916667rem; }
.model-config input { width:100%; min-width:0; height:32px; font-weight:400; }
.model-config .asr-option { display:flex; align-items:center; gap:8px; }
.model-config .asr-option input { width:16px; height:16px; margin:0; }
.model-config p { margin:0; font-size:0.916667rem; line-height:1.65; color:var(--muted); }
.model-config .hosted-free-banner {
  padding:8px 10px;
  border-radius:var(--r-ctrl);
  background:color-mix(in srgb, var(--selected) 55%, var(--panel));
  border:var(--border-w) solid var(--border);
  color:var(--text);
}
.model-config .hosted-free-banner.is-exhausted {
  background:color-mix(in srgb, var(--danger) 10%, var(--panel));
  border-color:color-mix(in srgb, var(--danger) 42%, var(--border));
}
.model-config .config-error { color:var(--danger); }
.config-actions { display:flex; gap:8px; }
</style>
