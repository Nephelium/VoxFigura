import { describe, expect, it } from 'vitest';
import {
  SPEAKER_REFERENCE_MAX_SECONDS,
  SPEAKER_REFERENCE_SAMPLE_RATE_HZ,
  downsampleMonoBox,
  encodeSpeakerReferenceAudioBufferBase64,
  selectSpeakerReferenceWindow,
} from './wav-encoding';

function decodeBase64Bytes(b64: string): Uint8Array {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

describe('wav-encoding speaker reference helpers', () => {
  it('keeps short clips intact without trimming', () => {
    const sr = 16000;
    const samples = new Float32Array(sr * 6).fill(0.2);
    const out = selectSpeakerReferenceWindow(samples, sr);
    expect(out.length).toBe(samples.length);
  });

  it('picks centered 15s window for uniform long speech', () => {
    const sr = 1000;
    const samples = new Float32Array(sr * 40);
    for (let i = 0; i < samples.length; i++) samples[i] = 0.25 * Math.sin(i * 0.1);
    const out = selectSpeakerReferenceWindow(samples, sr, 15);
    expect(out.length).toBe(sr * 15);
    const expectedStart = Math.floor((samples.length - sr * 15) / 2);
    expect(out[0]).toBeCloseTo(samples[expectedStart], 6);
  });

  it('prefers speech-active window when the center of a long clip is silent', () => {
    const sr = 1000;
    const samples = new Float32Array(sr * 40); // all silent
    // Put strong speech only in [1s, 12s)
    for (let i = sr * 1; i < sr * 12; i++) samples[i] = 0.4 * Math.sin(i * 0.2);
    const out = selectSpeakerReferenceWindow(samples, sr, 15);
    expect(out.length).toBe(sr * 15);
    let energy = 0;
    for (let i = 0; i < out.length; i++) energy += out[i] * out[i];
    expect(energy).toBeGreaterThan(100);
  });

  it('downsamples 48 kHz mono to 16 kHz preserving amplitude and length', () => {
    const srcRate = 48000;
    const samples = new Float32Array(srcRate * 2).fill(0.5);
    const { samples: ds, sampleRate } = downsampleMonoBox(samples, srcRate, 16000);
    expect(sampleRate).toBe(16000);
    expect(ds.length).toBe(32000);
    expect(ds[0]).toBeCloseTo(0.5, 5);
    expect(ds[ds.length - 1]).toBeCloseTo(0.5, 5);
  });

  it('encodes a 39.2s 48 kHz AudioBuffer into a 15s 16 kHz mono WAV base64 payload', () => {
    const sr = 48000;
    const totalSamples = Math.round(39.2 * sr);
    const ch0 = new Float32Array(totalSamples);
    for (let i = 0; i < totalSamples; i++) ch0[i] = 0.3 * Math.sin((2 * Math.PI * 200 * i) / sr);
    const fakeBuffer = {
      sampleRate: sr,
      getChannelData: () => ch0,
    };
    const b64 = encodeSpeakerReferenceAudioBufferBase64(fakeBuffer);
    const bytes = decodeBase64Bytes(b64);
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    expect(String.fromCharCode(...bytes.subarray(0, 4))).toBe('RIFF');
    expect(String.fromCharCode(...bytes.subarray(8, 12))).toBe('WAVE');
    expect(view.getUint16(22, true)).toBe(1); // mono
    expect(view.getUint32(24, true)).toBe(SPEAKER_REFERENCE_SAMPLE_RATE_HZ);
    const dataBytes = view.getUint32(40, true);
    expect(dataBytes).toBe(SPEAKER_REFERENCE_MAX_SECONDS * SPEAKER_REFERENCE_SAMPLE_RATE_HZ * 2);
    expect(bytes.byteLength).toBe(44 + dataBytes);
  });
});
