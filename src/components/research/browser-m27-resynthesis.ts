import { SAMPLE_RATE_HZ } from '@vocalcut/core';
import { defaultVtlTransport } from '@vocalcut/model-adapters';
import { decodeBrowserAnalysisAudio, prepareBrowserSpeakerReference } from '@/data/browser-audio-analysis';
import { M33_NEUTRAL, m27PaToM33Phys } from '@/data/browser-m33';
import { synthesizeBrowserDense } from '@/data/browser-synthesis';
import { DEFAULT_FEMALE_SPEAKER_F0_HZ, DEFAULT_FEMALE_SPEAKER_ID } from '@/data/synthesis-speaker';
import { t } from '@/i18n';

export interface BrowserResynthesisInput {
  rows: number[][];
  m33Rows?: number[][];
  m33F0?: number[];
  m33Voiced?: number[];
  sourceFile?: Blob | null;
  speakerFile?: Blob | null;
  speakerProfile?: 'default-male' | 'default-female' | 'jingjing-lecture';
  matchSpeakerF0: boolean;
  audioGain: 'peak' | 'original';
  signal?: AbortSignal;
}

function clamp(value: number, low: number, high: number): number {
  return Math.min(high, Math.max(low, value));
}

function encodeFloat32ToWavBlob(samples: Float32Array, sampleRate: number = SAMPLE_RATE_HZ): Blob {
  const numSamples = samples.length;
  const buf = new ArrayBuffer(44 + numSamples * 2);
  const view = new DataView(buf);
  const writeStr = (off: number, str: string) => {
    for (let i = 0; i < str.length; i++) view.setUint8(off + i, str.charCodeAt(i));
  };
  writeStr(0, 'RIFF');
  view.setUint32(4, 36 + numSamples * 2, true);
  writeStr(8, 'WAVE');
  writeStr(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  writeStr(36, 'data');
  view.setUint32(40, numSamples * 2, true);
  let offset = 44;
  for (let i = 0; i < numSamples; i++) {
    const s = clamp(samples[i], -1, 1);
    view.setInt16(offset, s < 0 ? s * 0x8000 : s * 0x7fff, true);
    offset += 2;
  }
  return new Blob([buf], { type: 'audio/wav' });
}

function base64ToWavBlob(b64?: unknown): Blob | null {
  if (typeof b64 !== 'string' || !b64) return null;
  const bin = atob(b64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return new Blob([bytes], { type: 'audio/wav' });
}

async function blobToBase64(blob: Blob): Promise<string> {
  const bytes = new Uint8Array(await blob.arrayBuffer());
  let bin = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    bin += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(bin);
}

function medianPositive(values: number[]): number | null {
  const valid = values.filter((v) => Number.isFinite(v) && v > 0).sort((a, b) => a - b);
  if (valid.length < 3) return null;
  const mid = Math.floor(valid.length / 2);
  return valid.length % 2 ? valid[mid] : (valid[mid - 1] + valid[mid]) / 2;
}

function buildTract19Frames(rows: number[][], m33Rows?: number[][]): number[][] {
  return rows.map((r, i) => {
    const m = m33Rows?.[i];
    const trx = m && m.length === 33 ? m[17] : M33_NEUTRAL[17];
    const tryVal = m && m.length === 33 ? m[18] : M33_NEUTRAL[18];
    return [...r.slice(0, 14), trx, tryVal, r[14], r[15], r[16]];
  });
}

export async function resynthesizeBrowserNeuralWav(input: BrowserResynthesisInput): Promise<Blob> {
  const { rows, audioGain, signal } = input;
  const n50 = rows.length;
  if (!n50) throw new Error(t('research.recon.web.errEmptyNeural'));

  const hasNativeM33 = Boolean(input.m33Rows && input.m33Rows.length === n50);
  const lifted = hasNativeM33 ? null : m27PaToM33Phys(rows);
  const m33Rows = hasNativeM33 ? input.m33Rows!.map((r) => r.slice()) : lifted!.m33Phys;
  const f0Track =
    hasNativeM33 && input.m33F0 && input.m33F0.length === n50
      ? input.m33F0.slice()
      : lifted
        ? Array.from(lifted.f0Hz)
        : rows.map((r) => Math.max(20, r[17]));
  const voicedTrack =
    hasNativeM33 && input.m33Voiced && input.m33Voiced.length === n50
      ? input.m33Voiced.slice()
      : lifted
        ? Array.from(lifted.voiced)
        : rows.map((r) => (r[18] > 5 && r[23] > 0.12 ? 1 : 0));

  let speakerWavBase64: string | undefined;
  let speakerProfile: string | undefined;
  let targetF0Hz: number | null = null;

  if (input.speakerFile) {
    speakerWavBase64 = await blobToBase64(input.speakerFile);
    if (input.matchSpeakerF0) {
      try {
        const pcm = await decodeBrowserAnalysisAudio(input.speakerFile);
        const ref = await prepareBrowserSpeakerReference(pcm, signal);
        targetF0Hz = ref.medianF0Hz;
      } catch {
        targetF0Hz = null;
      }
    }
  } else if (input.speakerProfile === DEFAULT_FEMALE_SPEAKER_ID) {
    speakerProfile = DEFAULT_FEMALE_SPEAKER_ID;
    if (input.matchSpeakerF0) targetF0Hz = DEFAULT_FEMALE_SPEAKER_F0_HZ;
  } else if (input.speakerProfile) {
    speakerProfile = 'default-male';
    if (input.matchSpeakerF0) targetF0Hz = 165;
  } else if (input.sourceFile) {
    // 'input' voice: preserve source speaker timbre via Vox2Spk-Lite
    speakerWavBase64 = await blobToBase64(input.sourceFile);
  } else {
    speakerProfile = 'default-male';
  }

  if (targetF0Hz !== null) {
    const voicedF0 = f0Track.filter((_, i) => voicedTrack[i] > 0.35 && rows[i][18] > 100);
    const srcMedian = medianPositive(voicedF0);
    if (srcMedian) {
      const ratio = clamp(targetF0Hz / srcMedian, 0.45, 2.2);
      for (let i = 0; i < n50; i++) {
        f0Track[i] = clamp(f0Track[i] * ratio, 40, 1200);
      }
    }
  }

  const ctx = new OfflineAudioContext(1, Math.max(1, n50 * 960), SAMPLE_RATE_HZ);
  const rendered = await synthesizeBrowserDense(
    {
      speaker: 'JD2',
      step_hz: 50,
      tract_frames: buildTract19Frames(rows, m33Rows),
      larynx_height_frames: m33Rows.map((r) => r[19]),
      f0_hz: f0Track.map((hz) => Math.max(20, hz)),
      pressure_pa: m33Rows.map((r) => clamp(r[20], 0, 1600)),
      glottis_frames: rows.map((r) => r.slice(19, 27)),
      m33_50hz_phys: m33Rows,
      m33_f0_hz: f0Track,
      m33_voiced: voicedTrack,
      sample_count: n50 * 960,
      audio_gain: audioGain,
      predict_articulation: false,
      ...(speakerWavBase64 ? { speaker_wav_base64: speakerWavBase64 } : { speaker_profile: speakerProfile ?? 'default-male' }),
    },
    ctx,
    signal,
  );
  return encodeFloat32ToWavBlob(rendered.buffer.getChannelData(0), rendered.buffer.sampleRate);
}

export async function resynthesizeBrowserPhysicalWav(input: BrowserResynthesisInput): Promise<Blob> {
  const { rows, m33Rows, audioGain, signal } = input;
  const n50 = rows.length;
  if (!n50) throw new Error(t('research.recon.web.errEmptyPhysical'));

  const res = await defaultVtlTransport.requestSynthesizeRaw(
    {
      speaker: 'JD2',
      step_hz: 50,
      tract_frames: buildTract19Frames(rows, m33Rows),
      f0_hz: rows.map((r) => clamp(r[17], 40, 600)),
      pressure_pa: rows.map((r) => clamp(r[18], 0, 1600)),
      glottis_frames: rows.map((r) => r.slice(19, 27)),
      sample_count: n50 * 960,
      audio_gain: audioGain,
      synth_mode: 'vtl',
    },
    { signal, timeoutMs: 180_000 },
  );
  if (!res.ok) throw new Error(res.error.hint || t('research.recon.web.errVtlResynth'));
  if (res.value.kind !== 'json') throw new Error(t('research.recon.web.errVtlFormat'));
  const blob = base64ToWavBlob(res.value.data.wav_base64);
  if (!blob) throw new Error(t('research.recon.web.errVtlNoWav'));
  return blob;
}
