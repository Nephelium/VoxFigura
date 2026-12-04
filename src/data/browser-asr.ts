import AsrWorker from './browser-asr.worker?worker';
import { browserModelBytes, browserModelCacheEntry, browserModelCatalog } from './browser-models';
import { trackForegroundModelAction } from './browser-model-activity';
import { DEFAULT_LOCAL_ASR_MODEL, type WhisperInstallStatus } from './whisper-models';

const ids = ['SenseVoice-Small', 'sensevoice-tokens'];
export async function browserAsrStatus(action?: 'install' | 'remove'): Promise<WhisperInstallStatus> {
  const catalog = await browserModelCatalog();
  const model = DEFAULT_LOCAL_ASR_MODEL;
  if (!ids.every(id => catalog[id])) return { model, state: 'missing', models: [], hint: '此网页尚未配置 SenseVoice-Small 下载源' };
  if (action === 'install') {
    await trackForegroundModelAction('安装 SenseVoice 识别模型', () => Promise.all(ids.map(browserModelBytes)));
  }
  const entries = await Promise.all(ids.map(browserModelCacheEntry));
  if (action === 'remove') await Promise.all(entries.map(entry => entry?.cache.delete(entry.url)));
  const installed = action !== 'remove' && entries.every(entry => entry?.present);
  const size = ids.reduce((sum, id) => sum + catalog[id].bytes, 0);
  return { model, state: installed ? 'ready' : 'missing', models: [{ id: model, size_bytes: size, installed }] };
}

export async function browserTranscribe(file: Blob, lang: string, cancel: AbortSignal): Promise<{ text: string; lang: string }> {
  cancel.throwIfAborted();
  const audio = await new OfflineAudioContext(1, 1, 16000).decodeAudioData(await file.arrayBuffer());
  if (audio.duration < 0.08 || audio.duration > 60) throw new Error('单次识别支持 80 毫秒至 60 秒录音');
  const chCount = Math.max(1, audio.numberOfChannels);
  let samples: Float32Array;
  if (chCount === 1) {
    samples = audio.getChannelData(0);
  } else {
    const mono = new Float32Array(audio.length);
    const inv = 1 / chCount;
    for (let ch = 0; ch < chCount; ch++) {
      const chan = audio.getChannelData(ch);
      for (let i = 0; i < audio.length; i++) mono[i] += chan[i] * inv;
    }
    samples = mono;
  }
  if (!samples.some(value => Math.abs(value) >= 1e-5)) throw new Error('录音几乎静音');
  return await trackForegroundModelAction('SenseVoice 语音识别', async () => {
    cancel.throwIfAborted();
    const worker = new AsrWorker();
    const signal = AbortSignal.any([cancel, AbortSignal.timeout(300_000)]);
    let abort: () => void;
    try {
      return await new Promise((resolve, reject) => {
        abort = () => reject(signal.reason);
        signal.addEventListener('abort', abort, { once: true });
        worker.onmessage = ({ data }) => data.error ? reject(new Error(data.error)) : resolve(data.result);
        worker.onerror = e => reject(new Error(e.message || '网页语音识别运行失败'));
        worker.postMessage({ samples, lang });
      });
    } finally {
      signal.removeEventListener('abort', abort!);
      worker.terminate();
    }
  });
}
