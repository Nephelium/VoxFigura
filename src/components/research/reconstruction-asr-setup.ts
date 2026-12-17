import { ref, watch, type ComputedRef, type Ref } from 'vue';
import { defaultM27Adapter } from '@vocalcut/model-adapters';
import {
  DEFAULT_LOCAL_ASR_MODEL,
  localWhisperEnabled,
  type WhisperInstallStatus,
  type WhisperModelId,
} from '@/data/whisper-models';
import { t } from '@/i18n';

async function fetchInstallStatus(
  method: 'GET' | 'POST',
  model: WhisperModelId | null,
  cancel: AbortSignal,
  action?: 'install' | 'remove',
): Promise<WhisperInstallStatus> {
  if (__APP_STATIC_WEB__) {
    cancel.throwIfAborted();
    const { browserAsrStatus } = await import('@/data/browser-asr');
    return browserAsrStatus(action);
  }
  const res = await defaultM27Adapter.asrInstall<WhisperInstallStatus & Record<string, unknown>>(
    method,
    model ?? DEFAULT_LOCAL_ASR_MODEL,
    { signal: cancel, timeoutMs: 8000, action },
  );
  if (!res.ok) {
    throw new Error(res.error.hint || t('research.recon.asr.errConnect'));
  }
  const data = res.value;
  if (!Array.isArray(data.models) || !['ready', 'missing', 'installing', 'failed'].includes(data.state)) {
    throw new Error(t('research.recon.asr.errConnect'));
  }
  return data;
}

export function useLocalAsrSetup(
  active: ComputedRef<boolean>,
  selected: Ref<WhisperModelId | null>,
  selectModel: (id: WhisperModelId) => void,
) {
  const status = ref<WhisperInstallStatus | null>(null);
  const message = ref('');
  const pendingModel = ref<WhisperModelId | null>(null);
  let requests: AbortController | undefined;
  let inFlight: AbortController | undefined;
  let poll: ReturnType<typeof setTimeout> | undefined;

  async function update(
    method: 'GET' | 'POST',
    model: WhisperModelId | null = selected.value ?? DEFAULT_LOCAL_ASR_MODEL,
    action?: 'install' | 'remove',
  ) {
    const session = requests;
    if (!session || (method === 'GET' && pendingModel.value)) return;
    clearTimeout(poll);
    inFlight?.abort();
    const request = new AbortController();
    inFlight = request;
    const signal = AbortSignal.any([session.signal, request.signal]);
    const targetModel = model ?? DEFAULT_LOCAL_ASR_MODEL;
    if (method === 'POST') pendingModel.value = targetModel;
    try {
      const next = await fetchInstallStatus(method, targetModel, signal, action);
      if (signal.aborted) return;
      const wasInstalling = status.value?.state === 'installing';
      status.value = next;
      if (method === 'POST' && action !== 'remove') selectModel(next.model);
      if (action === 'remove') {
        message.value = t('research.recon.asr.removedCache');
      } else if (next.state === 'ready') {
        message.value = wasInstalling ? t('research.recon.asr.readyAfterInstall') : '';
      } else if (next.state === 'installing') {
        message.value = next.hint ?? t('research.recon.asr.downloading');
      } else if (next.state === 'failed') {
        message.value = next.hint ?? t('research.recon.asr.incomplete');
      } else {
        message.value = next.models.length ? '' : (next.hint ?? '');
      }
      if (next.installing_model || next.state === 'installing') {
        poll = setTimeout(() => void update('GET', targetModel), 800);
      }
    } catch (error) {
      if (signal.aborted) return;
      message.value =
        error instanceof Error && method === 'POST'
          ? error.message
          : t('research.recon.asr.errStatus');
      if (status.value?.installing_model || status.value?.state === 'installing') {
        poll = setTimeout(() => void update('GET', targetModel), 2500);
      }
    } finally {
      if (!signal.aborted && method === 'POST') pendingModel.value = null;
    }
  }

  watch(
    [active, selected],
    ([enabled], _, cleanup) => {
      if (!enabled || !localWhisperEnabled) {
        status.value = null;
        message.value = '';
        pendingModel.value = null;
        return;
      }
      const session = new AbortController();
      requests = session;
      cleanup(() => {
        clearTimeout(poll);
        session.abort();
        requests = undefined;
      });
      void update('GET');
    },
    { immediate: true },
  );

  return {
    status,
    message,
    pendingModel,
    choose(model: WhisperModelId = DEFAULT_LOCAL_ASR_MODEL) {
      if (pendingModel.value) return;
      if (status.value?.models.some((choice) => choice.id === model && choice.installed) && status.value?.state === 'ready') {
        selectModel(model);
      } else {
        void update('POST', model, 'install');
      }
    },
    remove(model: WhisperModelId = DEFAULT_LOCAL_ASR_MODEL) {
      if (pendingModel.value) return;
      void update('POST', model, 'remove');
    },
    refresh: () => update('GET'),
  };
}
