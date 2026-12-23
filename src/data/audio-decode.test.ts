import { describe, expect, it, vi, afterEach } from 'vitest';
import {
  AUDIO_FILE_ACCEPT,
  AUDIO_FILE_EXT_RE,
  STUDIO_AUDIO_ONLY_EXT_RE,
  detectAudioSampleRate,
  decodeAudioBlob,
  isAudioFile,
  resolvePlayableAudioBlob,
} from './audio-decode';

function buildMinimalWav(sampleRate: number): ArrayBuffer {
  const buf = new ArrayBuffer(44);
  const view = new DataView(buf);
  const write = (off: number, s: string) => {
    for (let i = 0; i < s.length; i++) view.setUint8(off + i, s.charCodeAt(i));
  };
  write(0, 'RIFF');
  view.setUint32(4, 36, true);
  write(8, 'WAVE');
  write(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  write(36, 'data');
  view.setUint32(40, 0, true);
  return buf;
}

function buildMinimalFlacHeader(sampleRate: number): ArrayBuffer {
  // fLaC + STREAMINFO metadata block (type 0, last=1, length=34)
  const buf = new ArrayBuffer(4 + 4 + 34);
  const u8 = new Uint8Array(buf);
  u8.set([0x66, 0x4c, 0x61, 0x43], 0); // fLaC
  u8[4] = 0x80; // last=1, type=0 (STREAMINFO)
  u8[5] = 0x00;
  u8[6] = 0x00;
  u8[7] = 34;
  // STREAMINFO body starts at offset 8; sample rate is 20 bits at body[10..12]
  u8[8 + 10] = (sampleRate >> 12) & 0xff;
  u8[8 + 11] = (sampleRate >> 4) & 0xff;
  u8[8 + 12] = (sampleRate & 0x0f) << 4;
  return buf;
}

function buildMinimalAiffHeader(sampleRate: number): ArrayBuffer {
  // FORM + size + AIFF + COMM chunk (18 bytes)
  const buf = new ArrayBuffer(12 + 8 + 18);
  const u8 = new Uint8Array(buf);
  const view = new DataView(buf);
  const write = (off: number, s: string) => {
    for (let i = 0; i < s.length; i++) u8[off + i] = s.charCodeAt(i);
  };
  write(0, 'FORM');
  view.setUint32(4, buf.byteLength - 8, false);
  write(8, 'AIFF');
  write(12, 'COMM');
  view.setUint32(16, 18, false);
  // Encode 80-bit IEEE 754 extended float for integer sampleRate
  const exp = Math.floor(Math.log2(sampleRate));
  const scaled = Math.round(sampleRate * Math.pow(2, 31 - exp));
  view.setUint16(20 + 8, 16383 + exp, false);
  view.setUint32(20 + 10, scaled >>> 0, false);
  view.setUint32(20 + 14, 0, false);
  return buf;
}

function buildMinimalOggOpusHeader(): ArrayBuffer {
  const buf = new ArrayBuffer(48);
  const u8 = new Uint8Array(buf);
  const write = (off: number, s: string) => {
    for (let i = 0; i < s.length; i++) u8[off + i] = s.charCodeAt(i);
  };
  write(0, 'OggS');
  u8[26] = 1; // 1 segment
  u8[27] = 19;
  write(28, 'OpusHead');
  return buf;
}

describe('audio-decode format registry and header parsing', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it('recognizes FLAC, WAV, MP3, OGG, Opus, M4A, AAC, AIFF, WMA, AMR, SPH and exposes accept string', () => {
    for (const ext of ['wav', 'flac', 'mp3', 'ogg', 'oga', 'opus', 'm4a', 'aac', 'webm', 'aif', 'aiff', 'wma', 'amr', 'wv', 'ape', 'caf', 'au', 'sph', 'nist']) {
      expect(AUDIO_FILE_ACCEPT).toContain(`.${ext}`);
      expect(AUDIO_FILE_EXT_RE.test(`sample.${ext}`)).toBe(true);
      expect(isAudioFile({ name: `clip.${ext.toUpperCase()}`, type: '' })).toBe(true);
    }
    expect(isAudioFile({ name: 'blob_without_ext', type: 'audio/flac' })).toBe(true);
    expect(isAudioFile({ name: 'notes.txt', type: 'text/plain' })).toBe(false);
    // Studio treats .webm without audio/ MIME as video, while keeping .flac/.opus/.aiff as audio
    expect(STUDIO_AUDIO_ONLY_EXT_RE.test('flac')).toBe(true);
    expect(STUDIO_AUDIO_ONLY_EXT_RE.test('opus')).toBe(true);
    expect(STUDIO_AUDIO_ONLY_EXT_RE.test('aiff')).toBe(true);
    expect(STUDIO_AUDIO_ONLY_EXT_RE.test('webm')).toBe(false);
  });

  it('detects native sample rates from WAV, FLAC, AIFF, and OGG Opus headers', () => {
    expect(detectAudioSampleRate(buildMinimalWav(44100))).toBe(44100);
    expect(detectAudioSampleRate(buildMinimalFlacHeader(96000))).toBe(96000);
    expect(detectAudioSampleRate(buildMinimalFlacHeader(44100))).toBe(44100);
    expect(detectAudioSampleRate(buildMinimalAiffHeader(48000))).toBe(48000);
    expect(detectAudioSampleRate(buildMinimalOggOpusHeader())).toBe(48000);
    expect(detectAudioSampleRate(new ArrayBuffer(8))).toBeUndefined();
  });

  it('falls back to /api/models/audio-decode on desktop when Web Audio fails and caches the transcoded WAV', async () => {
    const fakeWav = buildMinimalWav(44100);
    const fakeBuffer = {
      sampleRate: 44100,
      length: 4410,
      duration: 0.1,
      numberOfChannels: 1,
      getChannelData: () => new Float32Array(4410),
    } as unknown as AudioBuffer;

    class MockOfflineAudioContext {
      decodeAudioData(buf: ArrayBuffer) {
        const head = new Uint8Array(buf);
        // Only succeed once transcoded to RIFF/WAVE
        if (head.length >= 4 && head[0] === 0x52 && head[1] === 0x49 && head[2] === 0x46 && head[3] === 0x46) {
          return Promise.resolve(fakeBuffer);
        }
        return Promise.reject(new DOMException('Unable to decode audio data', 'EncodingError'));
      }
    }
    vi.stubGlobal('OfflineAudioContext', MockOfflineAudioContext);

    const fetchMock = vi.fn(async (_url: string, _init?: RequestInit) => new Response(fakeWav, {
      status: 200,
      headers: { 'Content-Type': 'audio/wav' },
    }));
    vi.stubGlobal('fetch', fetchMock);

    const aiffFile = new File([buildMinimalAiffHeader(44100)], 'vowel.aiff', { type: 'audio/aiff' });
    const first = await resolvePlayableAudioBlob(aiffFile);
    expect(first.transcoded).toBe(true);
    expect(first.buffer.sampleRate).toBe(44100);
    expect(first.playableBlob.type).toBe('audio/wav');
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(String(fetchMock.mock.calls[0][0])).toContain('/api/models/audio-decode?filename=vowel.aiff');

    // Second call on the same Blob hits WeakMap cache without extra engine round-trip
    const second = await decodeAudioBlob(aiffFile);
    expect(second.sampleRate).toBe(44100);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});
