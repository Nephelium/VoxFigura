import { defaultM27Adapter, type M27AlignRequest, type M27Alignment } from '@vocalcut/model-adapters';
import { blobToBase64 } from './research-utils';
import { t } from '@/i18n';

type AlignOptions = Omit<M27AlignRequest, 'wav_base64'> & { signal?: AbortSignal };

export async function alignRecording(file: Blob, options: AlignOptions): Promise<M27Alignment> {
  const rawLang = options.lang ?? 'auto';
  const purePhone = rawLang === 'ipa';
  const cleanText = purePhone ? '' : (options.text ?? '').trim();
  const mode: 'guided' | 'blind' = purePhone ? 'blind' : (options.alignment_mode ?? (cleanText ? 'guided' : 'blind'));
  if (__APP_STATIC_WEB__) {
    const timeout = AbortSignal.timeout(180_000);
    const signal = options.signal ? AbortSignal.any([options.signal, timeout]) : timeout;
    const { decodeBrowserAnalysisAudio, analyzeBrowserTract50Hz } = await import('@/data/browser-audio-analysis');
    const samples = await decodeBrowserAnalysisAudio(file);
    const guide = { text: cleanText, lang: rawLang, mode };
    const result = await analyzeBrowserTract50Hz(samples, true, signal, guide);
    if (!result.alignment) throw new Error(result.alignmentError?.hint || t('research.recon.err.noPhoneBounds'));
    return result.alignment;
  }
  const wav_base64 = await blobToBase64(file);
  options.signal?.throwIfAborted();
  const result = await defaultM27Adapter.align({
    ...options,
    text: cleanText,
    lang: rawLang,
    alignment_mode: mode,
    wav_base64,
  });
  if (!result.ok) throw new Error(result.error.hint);
  return result.value.alignment;
}
