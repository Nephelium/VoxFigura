// ONNX ModelProto keeps metadata_props in field 14, separate from the graph.
// ORT Web exposes tensor metadata, but not this custom model metadata map.
export function modelMetadata(bytes: Uint8Array): Map<string, string> {
  const decoder = new TextDecoder();
  const metadata = new Map<string, string>();
  let offset = 0;
  function varint(): number {
    let value = 0;
    let shift = 0;
    while (offset < bytes.length && shift <= 49) {
      const next = bytes[offset++];
      value += (next & 127) * 2 ** shift;
      if (next < 128) return value;
      shift += 7;
    }
    throw new Error('无效的 ONNX 元数据');
  }
  function skip(wire: number): void {
    if (wire === 0) varint();
    else if (wire === 1) offset += 8;
    else if (wire === 2) { const length = varint(); offset += length; }
    else if (wire === 5) offset += 4;
    else throw new Error('不支持的 ONNX 元数据字段');
  }
  while (offset < bytes.length) {
    const tag = varint();
    if (tag !== (14 * 8 + 2)) { skip(tag & 7); continue; }
    const length = varint();
    const end = offset + length;
    let key = '';
    let value = '';
    while (offset < end) {
      const entry = varint();
      if (entry !== 10 && entry !== 18) { skip(entry & 7); continue; }
      const size = varint();
      const text = decoder.decode(bytes.subarray(offset, offset + size));
      if (entry === 10) key = text;
      else value = text;
      offset += size;
    }
    if (key) metadata.set(key, value);
  }
  return metadata;
}

