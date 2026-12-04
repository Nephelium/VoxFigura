import { defaultM27Adapter, type M27AlignRequest, type M27Alignment } from '@vocalcut/model-adapters';
import { blobToBase64 } from './research-utils';

type AlignOptions = Omit<M27AlignRequest, 'wav_base64'> & { signal?: AbortSignal };

export async function alignRecording(file: Blob, options: AlignOptions): Promise<M27Alignment> {
  const cleanText = (options.text ?? '').trim();
  const mode = options.alignment_mode ?? (cleanText ? 'guided' : 'blind');
  if (__APP_STATIC_WEB__) {
    if (!cleanText) throw new Error('纯网页版需填写参考文本后再执行原文对齐');
    const timeout = AbortSignal.timeout(180_000);
    const signal = options.signal ? AbortSignal.any([options.signal, timeout]) : timeout;
    const { decodeBrowserAnalysisAudio, analyzeBrowserTract50Hz } = await import('@/data/browser-audio-analysis');
    const samples = await decodeBrowserAnalysisAudio(file);
    const rawLang = options.lang ?? 'auto';
    const browserLang: 'auto' | 'zh' | 'en' = rawLang === 'zh' || rawLang === 'en' ? rawLang : 'auto';
    const guide = { text: cleanText, lang: browserLang };
    const result = await analyzeBrowserTract50Hz(samples, true, signal, guide);
    if (!result.alignment) throw new Error(result.alignmentError?.hint || '对齐结果缺少有效的音素边界');
    return result.alignment;
  }
  const wav_base64 = await blobToBase64(file);
  options.signal?.throwIfAborted();
  const result = await defaultM27Adapter.align({
    ...options,
    text: cleanText,
    alignment_mode: mode,
    wav_base64,
  });
  if (!result.ok) throw new Error(result.error.hint);
  return result.value.alignment;
}
