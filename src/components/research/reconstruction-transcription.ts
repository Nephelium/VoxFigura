import { defaultM27Adapter } from '@vocalcut/model-adapters';
import { blobToBase64 } from './research-utils';
import { audioBufferFile } from '@/data/workspace-transfer';
import { DEFAULT_LOCAL_ASR_MODEL, localWhisperEnabled, type WhisperModelId } from '@/data/whisper-models';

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
    if (!options.deepSeekKey) throw new Error('请先在 AI 助手中配置 DeepSeek API Key');
    return requestDeepSeekTranscription(file, cancel, options.deepSeekKey);
  }
  if (!localWhisperEnabled) throw new Error('本地语音转文字未启用，请配置在线 API 或直接填写参考文本');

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
    throw new Error(res.error.hint || '本地引擎未能转写录音');
  }
  return res.value;
}

async function prepareDeepSeekAudio(file: Blob, cancel: AbortSignal): Promise<File> {
  const sampleRateHz = 16000;
  const bytes = await file.arrayBuffer();
  cancel.throwIfAborted();
  const decoded = await new OfflineAudioContext(1, 1, sampleRateHz).decodeAudioData(bytes)
    .catch(() => { throw new Error('无法解码录音，请导入浏览器支持的音频格式'); });
  cancel.throwIfAborted();
  if (decoded.duration > 120) throw new Error('DeepSeek 单次最多识别 120 秒录音，请分段处理');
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
    throw new Error('纯网页静态版暂不提供在线 DeepSeek 转写代理，请在桌面版使用或切换到本地 SenseVoice-Small / 手动填词');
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
      throw new Error(data?.hint || `DeepSeek 未能转写录音（HTTP ${response.status}）`);
    }
    return { text: data.text.trim(), lang: undefined };
  } catch (error) {
    if (timeout.aborted) throw new Error('DeepSeek 语音识别超时，请缩短录音后重试');
    throw error;
  }
}
