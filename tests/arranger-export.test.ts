import { describe, expect, it } from 'vitest';
import { unzipSync } from 'fflate';
import { SAMPLE_RATE_HZ } from '@vocalcut/core';
import {
  StereoMixAccumulator,
  buildStoreZipBlob,
  encodeArrangement,
  encodeArrangementMix,
  encodeArrangementStemsZip,
  encodeWavChunks,
  isMemoryAllocationError,
  prepareTrackStem,
  type PreparedArrangementStem,
} from '../src/components/studio/arranger-export';

function makeFakeAudioBuffer(channels: Float32Array[], sampleRate = SAMPLE_RATE_HZ): AudioBuffer {
  const length = channels[0]?.length ?? 0;
  return {
    sampleRate,
    length,
    duration: length / sampleRate,
    numberOfChannels: channels.length,
    getChannelData: (ch: number) => channels[ch],
    copyFromChannel: () => {},
    copyToChannel: () => {},
  } as unknown as AudioBuffer;
}

function parseWavInt16Stereo(bytes: Uint8Array) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const ascii = (start: number, len: number) => String.fromCharCode(...bytes.slice(start, start + len));
  expect(ascii(0, 4)).toBe('RIFF');
  expect(ascii(8, 4)).toBe('WAVE');
  expect(ascii(12, 4)).toBe('fmt ');
  expect(ascii(36, 4)).toBe('data');
  const numChannels = view.getUint16(22, true);
  const sampleRate = view.getUint32(24, true);
  const bitsPerSample = view.getUint16(34, true);
  const dataBytes = view.getUint32(40, true);
  const frames = dataBytes / (numChannels * 2);
  const left = new Int16Array(frames);
  const right = new Int16Array(frames);
  for (let i = 0; i < frames; i++) {
    left[i] = view.getInt16(44 + i * numChannels * 2, true);
    right[i] = view.getInt16(44 + (i * numChannels + (numChannels > 1 ? 1 : 0)) * 2, true);
  }
  return { numChannels, sampleRate, bitsPerSample, frames, left, right };
}

describe('arranger-export streaming mix & low-memory packaging', () => {
  it('accumulates mono and stereo stems with offsets and releases memory cleanly', () => {
    const acc = new StereoMixAccumulator(4);
    acc.addChannels([new Float32Array([0.25, -0.5, 0.5])], 0.5, 1);
    acc.addChannels([new Float32Array([0.1, 0.2, 0.3]), new Float32Array([-0.1, -0.2, -0.3])], 1, 3);

    expect(acc.length).toBe(6);
    expect(acc.left[0]).toBeCloseTo(0, 6);
    expect(acc.left[1]).toBeCloseTo(0.125, 6);
    expect(acc.right[1]).toBeCloseTo(0.125, 6);
    expect(acc.left[3]).toBeCloseTo(0.35, 6);
    expect(acc.right[3]).toBeCloseTo(0.15, 6);
    expect(acc.left[5]).toBeCloseTo(0.3, 6);
    expect(acc.right[5]).toBeCloseTo(-0.3, 6);
    expect(acc.peak()).toBeCloseTo(0.35, 6);

    acc.release();
    expect(acc.length).toBe(0);
    expect(acc.left.length).toBe(0);
    expect(acc.right.length).toBe(0);
  });

  it('prepares single-input tracks with zero buffer copies and per-track peak protection', async () => {
    const voiceSamples = new Float32Array([0.5, -1.0, 0.25]);
    const voiceBuf = makeFakeAudioBuffer([voiceSamples]);
    const stem = await prepareTrackStem('Lead', [{ audio: voiceBuf, startSmp: 10, gain: 1.5 }]);

    expect(stem.channels).toHaveLength(1);
    expect(stem.channels[0]).toBe(voiceSamples);
    expect(stem.startSmp).toBe(10);
    expect(stem.endSmp).toBe(13);
    // rawPeak = 1.0, scaledPeak = 1.5 > 0.96 -> scaled to 0.95
    expect(stem.gain).toBeCloseTo(0.95, 6);
  });

  it('reuses mutable stereo instrument buffers in place when combining voice and instrument', async () => {
    const instL = new Float32Array([0.2, 0.4, 0.6, 0.2]);
    const instR = new Float32Array([-0.2, -0.4, -0.6, -0.2]);
    const voice = new Float32Array([0.8, 0.8]);
    const stem = await prepareTrackStem('Hybrid', [
      { audio: makeFakeAudioBuffer([voice]), startSmp: 1, gain: 1 },
      { audio: makeFakeAudioBuffer([instL, instR]), startSmp: 0, gain: 0.5, mutable: true },
    ]);

    expect(stem.channels[0]).toBe(instL);
    expect(stem.channels[1]).toBe(instR);
    // Before clip protection: left = [0.1, 1.0, 1.1, 0.1] -> peak = 1.1 -> scaled by 0.95 / 1.1
    const scale = 0.95 / 1.1;
    expect(stem.channels[0][2]).toBeCloseTo(1.1 * scale, 5);
    expect(stem.channels[1][2]).toBeCloseTo(0.5 * scale, 5);
  });

  it('streams multi-track mixdown to chunked WAV across chunk boundaries and normalizes peaks', async () => {
    // 270,000 frames crosses the 262,144-frame WAV chunk boundary.
    const totalFrames = 270_000;
    const acc = new StereoMixAccumulator(totalFrames);
    const left = new Float32Array(totalFrames);
    const right = new Float32Array(totalFrames);
    left[0] = 1.0;
    right[0] = -1.0;
    left[262_143] = 2.0; // triggers peak normalization (peak = 2.0 -> scale = 0.5)
    right[262_144] = -1.0; // first frame of second chunk
    acc.addChannels([left, right], 1, 0);

    const blob = await encodeArrangementMix(acc, 'wav', new AbortController().signal);
    expect(acc.length).toBe(0);

    const parsed = parseWavInt16Stereo(new Uint8Array(await blob.arrayBuffer()));
    expect(parsed.numChannels).toBe(2);
    expect(parsed.sampleRate).toBe(SAMPLE_RATE_HZ);
    expect(parsed.bitsPerSample).toBe(16);
    expect(parsed.frames).toBe(totalFrames);
    // Scaled by 0.5: 1.0 -> 0.5 (~16383), 2.0 -> 1.0 (32767), -1.0 -> -0.5 (-16384)
    expect(parsed.left[0]).toBe(16383);
    expect(parsed.right[0]).toBe(-16384);
    expect(parsed.left[262_143]).toBe(32767);
    expect(parsed.right[262_144]).toBe(-16384);
  });

  it('builds valid UTF-8 STORE ZIP archives with shared global peak scaling and releases stems progressively', async () => {
    const s1: PreparedArrangementStem = {
      name: '主唱/高音',
      channels: [new Float32Array([0.8, -0.8])],
      startSmp: 1,
      gain: 1,
      endSmp: 3,
    };
    const s2: PreparedArrangementStem = {
      name: '伴奏：钢琴',
      channels: [new Float32Array([0.8, 0.8, 0.4, 0.0]), new Float32Array([0.4, 0.8, 0.2, 0.0])],
      startSmp: 0,
      gain: 1,
      endSmp: 4,
    };
    const mix = new StereoMixAccumulator(4);
    mix.addPreparedStem(s1);
    mix.addPreparedStem(s2);
    const peak = Math.max(1, mix.peak()); // At frame 1, left = 0.8 + 0.8 = 1.6
    expect(peak).toBeCloseTo(1.6, 5);
    mix.release();

    const list: (PreparedArrangementStem | null)[] = [s1, s2];
    const zipBlob = await encodeArrangementStemsZip(list, 4, peak, 'wav', new AbortController().signal);
    expect(list[0]).toBeNull();
    expect(list[1]).toBeNull();

    const unzipped = unzipSync(new Uint8Array(await zipBlob.arrayBuffer()));
    const names = Object.keys(unzipped).sort();
    expect(names).toEqual(['01-主唱_高音.wav', '02-伴奏：钢琴.wav']);

    const track1 = parseWavInt16Stereo(unzipped['01-主唱_高音.wav']);
    expect(track1.frames).toBe(4);
    expect(track1.left[0]).toBe(0); // leading silence before startSmp = 1
    // 0.8 / 1.6 = 0.5 -> 16383; mono upmixed identically to L and R
    expect(track1.left[1]).toBe(16383);
    expect(track1.right[1]).toBe(16383);
    expect(track1.left[2]).toBe(-16384);
    expect(track1.left[3]).toBe(0);

    const track2 = parseWavInt16Stereo(unzipped['02-伴奏：钢琴.wav']);
    expect(track2.frames).toBe(4);
    expect(track2.left[0]).toBe(16383);
    expect(track2.right[0]).toBe(8191);
  });

  it('builds multi-chunk STORE ZIP blobs whose payload bytes match original chunks', async () => {
    const { chunks, byteLength } = encodeWavChunks([new Float32Array([0.25, -0.25])], 2, SAMPLE_RATE_HZ, {
      targetChannels: 2,
    });
    const zip = buildStoreZipBlob([{ name: '日本語トラック.wav', chunks, byteLength }]);
    const files = unzipSync(new Uint8Array(await zip.arrayBuffer()));
    expect(Object.keys(files)).toEqual(['日本語トラック.wav']);
    expect(files['日本語トラック.wav'].byteLength).toBe(byteLength);
  });

  it('detects real memory allocation errors without misclassifying aborts or normal errors', () => {
    expect(isMemoryAllocationError(new RangeError('Array buffer allocation failed'))).toBe(true);
    expect(isMemoryAllocationError(new RangeError('Invalid typed array length'))).toBe(true);
    expect(isMemoryAllocationError(new RangeError('WAV audio exceeds 4 GiB RIFF container limit'))).toBe(true);
    expect(isMemoryAllocationError(new DOMException('Out of memory', 'QuotaExceededError'))).toBe(true);
    expect(isMemoryAllocationError(new DOMException('Cannot allocate buffer', 'NotSupportedError'))).toBe(true);
    expect(isMemoryAllocationError(new DOMException('Aborted', 'AbortError'))).toBe(false);
    expect(isMemoryAllocationError(new Error('Network request failed'))).toBe(false);
  });

  it('supports encodeArrangement backward-compatible mix and separate WAV zip exports', async () => {
    const a = makeFakeAudioBuffer([new Float32Array([0.6, -0.6])]);
    const b = makeFakeAudioBuffer([new Float32Array([0.6, 0.0, 0.2]), new Float32Array([0.2, 0.0, -0.2])]);
    const signal = new AbortController().signal;

    const mixBlob = await encodeArrangement(
      [{ name: 'Track A', audio: a }, { name: 'Track B', audio: b }],
      'wav',
      false,
      signal,
    );
    const mixWav = parseWavInt16Stereo(new Uint8Array(await mixBlob.arrayBuffer()));
    expect(mixWav.frames).toBe(3);
    // Frame 0 left = 0.6 + 0.6 = 1.2 (peak = 1.2 -> scaled to 1.0 -> 32767)
    expect(mixWav.left[0]).toBe(32767);
    // Frame 0 right = 0.6 + 0.2 = 0.8 -> 0.8 / 1.2 = 0.6666... -> 21844
    expect(mixWav.right[0]).toBe(21844);

    const zipBlob = await encodeArrangement(
      [{ name: 'Track A', audio: a }, { name: 'Track B', audio: b }],
      'wav',
      true,
      signal,
    );
    const files = unzipSync(new Uint8Array(await zipBlob.arrayBuffer()));
    expect(Object.keys(files).sort()).toEqual(['01-Track A.wav', '02-Track B.wav']);
    const stemA = parseWavInt16Stereo(files['01-Track A.wav']);
    expect(stemA.frames).toBe(3);
    expect(stemA.left[0]).toBe(16383); // 0.6 / 1.2 = 0.5
    expect(stemA.left[2]).toBe(0);
  });
});
