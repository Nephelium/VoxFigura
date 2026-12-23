import { defaultM27Adapter } from '@vocalcut/model-adapters';
import { blobToBase64 } from './research-utils';
import { decodeAudioBlob } from '@/data/audio-decode';
import { audioBufferFile } from '@/data/workspace-transfer';
import { DEFAULT_LOCAL_ASR_MODEL, localWhisperEnabled, type WhisperModelId } from '@/data/whisper-models';
import { t } from '@/i18n';

type Language = 'auto' | 'zh' | 'en' | 'ja' | 'ko' | 'yue';

export type TranscriptionMode = 'local' | 'cloud';

export async function requestTranscription(
  file: Blob,
  lang: Language,
  cancel: AbortSignal,
  options: { deepSeekKey?: string; model?: WhisperModelId | null; mode?: TranscriptionMode } = {},
) {
  const mode: TranscriptionMode = options.mode ?? (options.deepSeekKey ? 'cloud' : 'local');
  if (mode === 'cloud') {
    if (!options.deepSeekKey) throw new Error(t('research.recon.err.needDeepSeekKey'));
    return requestDeepSeekTranscription(file, cancel, options.deepSeekKey);
  }
  if (!localWhisperEnabled) throw new Error(t('research.recon.err.localAsrDisabled'));

  if (__APP_STATIC_WEB__) {
    const { browserTranscribe } = await import('@/data/browser-asr');
    return browserTranscribe(file, lang, cancel);
  }
  const audio = await blobToBase64(file);
  cancel.throwIfAborted();
  const res = await defaultM27Adapter.transcribe(
    { wav_base64: audio, lang, model: options.model ?? DEFAULT_LOCAL_ASR_MODEL },
    { signal: cancel, timeoutMs: 125_000 },
  );
  if (!res.ok) {
    throw new Error(res.error.hint || t('research.recon.err.localAsrFailed'));
  }
  return res.value;
}

async function prepareDeepSeekAudio(file: Blob, cancel: AbortSignal): Promise<File> {
  const sampleRateHz = 16000;
  cancel.throwIfAborted();
  const decoded = await decodeAudioBlob(file, { sampleRate: sampleRateHz, maxSec: 120, signal: cancel })
    .catch((err) => {
      if (cancel.aborted) throw err;
      throw new Error(t('research.recon.err.decodeAudio'));
    });
  cancel.throwIfAborted();
  if (decoded.duration > 120) throw new Error(t('research.recon.err.deepSeekMaxLen'));
  if (decoded.numberOfChannels === 1) return audioBufferFile(decoded, 'speech');
  const mix = new OfflineAudioContext(1, decoded.length, sampleRateHz);
  const source = mix.createBufferSource();
  source.buffer = decoded;
  source.connect(mix.destination);
  source.start();
  return audioBufferFile(await mix.startRendering(), 'speech');
}

async function requestDeepSeekTranscription(file: Blob, cancel: AbortSignal, key: string) {
  if (__APP_STATIC_WEB__) {
    throw new Error(t('research.recon.err.deepSeekStaticWeb'));
  }
  const wav = await prepareDeepSeekAudio(file, cancel);
  cancel.throwIfAborted();
  const timeout = AbortSignal.timeout(125_000);
  try {
    const response = await fetch('/api/ai/deepseek-asr', {
      method: 'POST',
      headers: { 'Content-Type': 'audio/wav', 'X-LLM-BYOK-Key': key },
      body: wav,
      signal: AbortSignal.any([cancel, timeout]),
    });
    const data: { ok?: boolean; text?: string; hint?: string } | null =
      await response.json().catch(() => null);
    if (!response.ok || data?.ok !== true || typeof data.text !== 'string' || !data.text.trim()) {
      throw new Error(data?.hint || t('research.recon.err.deepSeekHttp', { status: response.status }));
    }
    return { text: data.text.trim(), lang: undefined };
  } catch (error) {
    if (timeout.aborted) throw new Error(t('research.recon.err.deepSeekTimeout'));
    throw error;
  }
}
