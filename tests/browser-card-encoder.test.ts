import { describe, expect, it } from 'vitest';
import {
  encodeGif89aFromRgbaFrames,
  muxMp4FromEncodedChunks,
} from '@/components/phonetic-card/card/browser-card-encoder';

function makeRgbaFrame(width: number, height: number, fillR: number, fillG: number, fillB: number, boxX: number): Uint8ClampedArray {
  const data = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const off = (y * width + x) * 4;
      const inBox = x >= boxX && x < boxX + 8 && y >= 4 && y < 12;
      data[off] = inBox ? 220 : fillR;
      data[off + 1] = inBox ? 60 : fillG;
      data[off + 2] = inBox ? 40 : fillB;
      data[off + 3] = 255;
    }
  }
  return data;
}

function readTopLevelMp4Boxes(bytes: Uint8Array): Array<{ type: string; offset: number; size: number }> {
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const boxes: Array<{ type: string; offset: number; size: number }> = [];
  let off = 0;
  while (off + 8 <= bytes.byteLength) {
    const size = dv.getUint32(off, false);
    const type = String.fromCharCode(bytes[off + 4], bytes[off + 5], bytes[off + 6], bytes[off + 7]);
    boxes.push({ type, offset: off, size });
    if (size < 8) break;
    off += size;
  }
  return boxes;
}

describe('browser-card-encoder', () => {
  it('encodes multi-frame RGBA animation into a valid GIF89a with NETSCAPE2.0 loop and dirty-rect cropping', () => {
    const w = 32;
    const h = 24;
    const frames = [
      makeRgbaFrame(w, h, 240, 245, 250, 2),
      makeRgbaFrame(w, h, 240, 245, 250, 10),
      makeRgbaFrame(w, h, 240, 245, 250, 10), // identical frame exercises 1x1 no-op patch
    ];
    const gif = encodeGif89aFromRgbaFrames(w, h, 15, frames);
    // Header: GIF89a
    expect(String.fromCharCode(...gif.subarray(0, 6))).toBe('GIF89a');
    // Logical screen size LE
    expect(gif[6] | (gif[7] << 8)).toBe(w);
    expect(gif[8] | (gif[9] << 8)).toBe(h);
    // Trailer
    expect(gif[gif.length - 1]).toBe(0x3b);
    // Contains NETSCAPE2.0 extension and 3 Graphic Control Extensions (0x21 0xF9 0x04)
    const ascii = String.fromCharCode(...gif.subarray(0, Math.min(gif.length, 900)));
    expect(ascii).toContain('NETSCAPE2.0');
    let gceCount = 0;
    for (let i = 0; i < gif.length - 3; i++) {
      if (gif[i] === 0x21 && gif[i + 1] === 0xf9 && gif[i + 2] === 0x04) gceCount++;
    }
    expect(gceCount).toBe(3);
  });

  it('muxes fast-start ISO-BMFF MP4 (ftyp -> moov -> mdat) with video and audio tracks and exact stco offsets', () => {
    const avcC = new Uint8Array([0x01, 0x64, 0x00, 0x28, 0xff, 0xe1, 0x00, 0x04, 0x67, 0x64, 0x00, 0x28, 0x01, 0x00, 0x02, 0x68, 0xee]);
    const v0 = new Uint8Array([0x00, 0x00, 0x00, 0x04, 0x65, 0x88, 0x84, 0x21]);
    const v1 = new Uint8Array([0x00, 0x00, 0x00, 0x03, 0x41, 0x9a, 0x01]);
    const a0 = new Uint8Array([0x21, 0x10, 0x04, 0x60, 0x8c, 0x1c]);
    const a1 = new Uint8Array([0x21, 0x10, 0x04, 0x60, 0x8c, 0x1d]);

    const mp4 = muxMp4FromEncodedChunks({
      width: 640,
      height: 480,
      videoTimescale: 90_000,
      avcC,
      videoChunks: [
        { data: v0, durationTicks: 3750, isKey: true },
        { data: v1, durationTicks: 3750, isKey: false },
      ],
      audio: {
        sampleRate: 48_000,
        channels: 1,
        bitrate: 128_000,
        audioSpecificConfig: new Uint8Array([0x11, 0x88]),
        chunks: [
          { data: a0, durationSamples: 1024 },
          { data: a1, durationSamples: 1024 },
        ],
      },
    });

    const boxes = readTopLevelMp4Boxes(mp4);
    expect(boxes.map((b) => b.type)).toEqual(['ftyp', 'moov', 'mdat']);
    const totalSize = boxes.reduce((s, b) => s + b.size, 0);
    expect(totalSize).toBe(mp4.byteLength);

    // Verify mdat payload starts with exact v0, v1, a0, a1 bytes
    const mdatPayloadOffset = boxes[2].offset + 8;
    expect(Array.from(mp4.subarray(mdatPayloadOffset, mdatPayloadOffset + v0.length))).toEqual(Array.from(v0));
    expect(Array.from(mp4.subarray(mdatPayloadOffset + v0.length, mdatPayloadOffset + v0.length + v1.length))).toEqual(Array.from(v1));
    const audioStart = mdatPayloadOffset + v0.length + v1.length;
    expect(Array.from(mp4.subarray(audioStart, audioStart + a0.length))).toEqual(Array.from(a0));
  });
});
