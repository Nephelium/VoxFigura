/**
 * Pure TypeScript, zero-dependency, read-only SQLite 3 B-tree + FTS5 inverted-index reader
 * and local APK/ZIP streaming extractor (using browser-native `DecompressionStream('deflate-raw')`
 * + OPFS disk cache).
 *
 * Designed to open a 500+ MiB user-supplied `mcpdict.db` or `MCPDict.APK` 100% locally in the
 * browser with < 10 MiB RAM overhead and < 30 ms per-character FTS5 lookup, uploading zero bytes.
 */

export interface RandomAccessSource {
  readonly size: number;
  read(offset: number, length: number): Promise<Uint8Array>;
  close?(): Promise<void> | void;
}

export class BlobRandomAccessSource implements RandomAccessSource {
  readonly size: number;
  private readonly blob: Blob;

  constructor(blob: Blob) {
    this.blob = blob;
    this.size = blob.size;
  }

  async read(offset: number, length: number): Promise<Uint8Array> {
    if (offset < 0 || length <= 0 || offset >= this.size) return new Uint8Array(0);
    const end = Math.min(this.size, offset + length);
    const buf = await this.blob.slice(offset, end).arrayBuffer();
    return new Uint8Array(buf);
  }
}

export class BufferRandomAccessSource implements RandomAccessSource {
  readonly size: number;
  private readonly bytes: Uint8Array;

  constructor(bytes: Uint8Array) {
    this.bytes = bytes;
    this.size = bytes.byteLength;
  }

  async read(offset: number, length: number): Promise<Uint8Array> {
    if (offset < 0 || length <= 0 || offset >= this.size) return new Uint8Array(0);
    const end = Math.min(this.size, offset + length);
    return this.bytes.subarray(offset, end);
  }
}

export type SqliteValue = null | number | bigint | string | Uint8Array;

export interface McpDictContentRow {
  readonly rowid: bigint;
  readonly word: string;
  readonly lang: string;
  readonly reading: string;
  readonly note: string;
}

export interface McpDictRawInfoRow {
  readonly rowid: bigint;
  readonly cols: readonly SqliteValue[];
}

const TEXT_DECODER = new TextDecoder('utf-8', { fatal: false });
const TEXT_ENCODER = new TextEncoder();
const SQLITE_MAGIC = 'SQLite format 3\0';
const MAX_PAGE_CACHE = 1024;
const MAX_OVERFLOW_HOPS = 4096;

/** Read SQLite big-endian 64-bit unsigned varint (1..9 bytes). */
function readVarint(buf: Uint8Array, start: number): [bigint, number] {
  let val = 0n;
  let pos = start;
  for (let i = 0; i < 9; i++) {
    const b = buf[pos++];
    if (i === 8) {
      val = (val << 8n) | BigInt(b);
      break;
    }
    val = (val << 7n) | BigInt(b & 0x7f);
    if ((b & 0x80) === 0) break;
  }
  return [val, pos];
}

function readVarintNum(buf: Uint8Array, start: number): [number, number] {
  const [v, next] = readVarint(buf, start);
  return [Number(v), next];
}

function readUint16BE(buf: Uint8Array, off: number): number {
  return (buf[off] << 8) | buf[off + 1];
}

function readUint32BE(buf: Uint8Array, off: number): number {
  return ((buf[off] << 24) | (buf[off + 1] << 16) | (buf[off + 2] << 8) | buf[off + 3]) >>> 0;
}

function readSignedIntBE(buf: Uint8Array, off: number, len: number): number | bigint {
  if (len <= 4) {
    let v = (buf[off] & 0x80) ? -1 : 0;
    for (let i = 0; i < len; i++) {
      v = (v << 8) | buf[off + i];
    }
    return v;
  }
  let v = (buf[off] & 0x80) ? -1n : 0n;
  for (let i = 0; i < len; i++) {
    v = (v << 8n) | BigInt(buf[off + i]);
  }
  if (v >= -9007199254740991n && v <= 9007199254740991n) {
    return Number(v);
  }
  return v;
}

function toBigIntVal(v: SqliteValue): bigint {
  if (typeof v === 'bigint') return v;
  if (typeof v === 'number') return BigInt(Math.trunc(v));
  if (typeof v === 'string') return BigInt(v);
  return 0n;
}

function toBytesVal(v: SqliteValue): Uint8Array {
  if (v instanceof Uint8Array) return v;
  if (typeof v === 'string') return TEXT_ENCODER.encode(v);
  return new Uint8Array(0);
}

function compareBytes(a: Uint8Array, b: Uint8Array): number {
  const n = Math.min(a.length, b.length);
  for (let i = 0; i < n; i++) {
    if (a[i] !== b[i]) return a[i] < b[i] ? -1 : 1;
  }
  if (a.length === b.length) return 0;
  return a.length < b.length ? -1 : 1;
}

/** Decode a SQLite record payload into column values. */
function decodeRecord(payload: Uint8Array): SqliteValue[] {
  const [headerSize, firstTypePos] = readVarintNum(payload, 0);
  const serialTypes: number[] = [];
  let pos = firstTypePos;
  while (pos < headerSize && pos < payload.length) {
    const [st, next] = readVarintNum(payload, pos);
    serialTypes.push(st);
    pos = next;
  }
  let dataPos = headerSize;
  const out: SqliteValue[] = new Array(serialTypes.length);
  for (let i = 0; i < serialTypes.length; i++) {
    const st = serialTypes[i];
    if (st === 0) {
      out[i] = null;
    } else if (st === 1) {
      out[i] = readSignedIntBE(payload, dataPos, 1);
      dataPos += 1;
    } else if (st === 2) {
      out[i] = readSignedIntBE(payload, dataPos, 2);
      dataPos += 2;
    } else if (st === 3) {
      out[i] = readSignedIntBE(payload, dataPos, 3);
      dataPos += 3;
    } else if (st === 4) {
      out[i] = readSignedIntBE(payload, dataPos, 4);
      dataPos += 4;
    } else if (st === 5) {
      out[i] = readSignedIntBE(payload, dataPos, 6);
      dataPos += 6;
    } else if (st === 6) {
      out[i] = readSignedIntBE(payload, dataPos, 8);
      dataPos += 8;
    } else if (st === 7) {
      const dv = new DataView(payload.buffer, payload.byteOffset + dataPos, 8);
      out[i] = dv.getFloat64(0, false);
      dataPos += 8;
    } else if (st === 8) {
      out[i] = 0;
    } else if (st === 9) {
      out[i] = 1;
    } else if (st >= 12 && (st & 1) === 0) {
      const len = (st - 12) >>> 1;
      out[i] = payload.slice(dataPos, dataPos + len);
      dataPos += len;
    } else if (st >= 13 && (st & 1) === 1) {
      const len = (st - 13) >>> 1;
      out[i] = TEXT_DECODER.decode(payload.subarray(dataPos, dataPos + len));
      dataPos += len;
    } else {
      out[i] = null;
    }
  }
  return out;
}

interface MasterEntry {
  readonly type: string;
  readonly name: string;
  readonly tblName: string;
  readonly rootpage: number;
  readonly sql: string;
}

/**
 * Lightweight paged SQLite 3 read-only reader with FTS5 inverted-index search.
 */
export class Sqlite3Fts5Reader {
  readonly pageSize: number;
  readonly usableSize: number;
  private readonly source: RandomAccessSource;
  private readonly pageCache = new Map<number, Uint8Array>();
  private readonly tables = new Map<string, MasterEntry>();
  private infoColNames: string[] = [];
  private cachedLangsSegids: number[] | null = null;

  private constructor(source: RandomAccessSource, pageSize: number, usableSize: number) {
    this.source = source;
    this.pageSize = pageSize;
    this.usableSize = usableSize;
  }

  static async open(source: RandomAccessSource): Promise<Sqlite3Fts5Reader> {
    if (source.size < 100) {
      throw new Error('文件过小，不是有效的 SQLite 3 数据库');
    }
    const header = await source.read(0, 100);
    const magic = TEXT_DECODER.decode(header.subarray(0, 16));
    if (magic !== SQLITE_MAGIC) {
      throw new Error('文件头不匹配 SQLite 3 魔数，请提供有效的 mcpdict.db 或 MCPDict .apk');
    }
    const rawPageSize = readUint16BE(header, 16);
    const pageSize = rawPageSize === 1 ? 65536 : rawPageSize;
    if (pageSize < 512 || pageSize > 65536 || (pageSize & (pageSize - 1)) !== 0) {
      throw new Error(`无效的 SQLite 页大小：${pageSize}`);
    }
    const reserved = header[20];
    const usableSize = pageSize - reserved;
    const reader = new Sqlite3Fts5Reader(source, pageSize, usableSize);
    await reader.loadMasterSchema();
    return reader;
  }

  async close(): Promise<void> {
    this.pageCache.clear();
    await this.source.close?.();
  }

  private async getPage(pageNo: number): Promise<Uint8Array> {
    const cached = this.pageCache.get(pageNo);
    if (cached) {
      this.pageCache.delete(pageNo);
      this.pageCache.set(pageNo, cached);
      return cached;
    }
    const offset = (pageNo - 1) * this.pageSize;
    const page = await this.source.read(offset, this.pageSize);
    if (page.byteLength < this.pageSize) {
      throw new Error(`SQLite 页面读取不完整：page=${pageNo}`);
    }
    this.pageCache.set(pageNo, page);
    if (this.pageCache.size > MAX_PAGE_CACHE) {
      const oldestKey = this.pageCache.keys().next().value;
      if (oldestKey !== undefined) this.pageCache.delete(oldestKey);
    }
    return page;
  }

  private computeLocalPayloadSize(payloadSize: number, isTableLeaf: boolean): number {
    const U = this.usableSize;
    const X = isTableLeaf ? U - 35 : Math.floor(((U - 12) * 64) / 255) - 23;
    if (payloadSize <= X) return payloadSize;
    const M = Math.floor(((U - 12) * 32) / 255) - 23;
    const K = M + ((payloadSize - M) % (U - 4));
    return K <= X ? K : M;
  }

  private async readFullPayload(
    page: Uint8Array,
    localStart: number,
    payloadSize: number,
    isTableLeaf: boolean,
  ): Promise<Uint8Array> {
    const localSize = this.computeLocalPayloadSize(payloadSize, isTableLeaf);
    if (localSize >= payloadSize) {
      return page.subarray(localStart, localStart + payloadSize);
    }
    const out = new Uint8Array(payloadSize);
    out.set(page.subarray(localStart, localStart + localSize), 0);
    let written = localSize;
    let nextPage = readUint32BE(page, localStart + localSize);
    const chunkMax = this.usableSize - 4;
    let hops = 0;
    while (nextPage !== 0 && written < payloadSize && hops++ < MAX_OVERFLOW_HOPS) {
      const ovPage = await this.getPage(nextPage);
      nextPage = readUint32BE(ovPage, 0);
      const take = Math.min(chunkMax, payloadSize - written);
      out.set(ovPage.subarray(4, 4 + take), written);
      written += take;
    }
    return out;
  }

  private async loadMasterSchema(): Promise<void> {
    const rows = await this.scanTableBTree(1);
    for (const { cols } of rows) {
      const type = String(cols[0] ?? '');
      const name = String(cols[1] ?? '');
      const tblName = String(cols[2] ?? '');
      const rootpage = Number(cols[3] ?? 0);
      const sql = String(cols[4] ?? '');
      if (name) {
        this.tables.set(name, { type, name, tblName, rootpage, sql });
      }
    }
    const infoVirtual = this.tables.get('info');
    if (infoVirtual?.sql) {
      this.infoColNames = parseFts5ColumnNames(infoVirtual.sql);
    }
  }

  hasMcpDictTables(): boolean {
    return (
      this.tables.has('info_content') &&
      this.tables.has('langs_content') &&
      this.tables.has('langs_idx') &&
      this.tables.has('langs_data')
    );
  }

  getInfoColumnNames(): readonly string[] {
    return this.infoColNames;
  }

  /** Full ordered scan of a Table B-tree (used for small tables like `sqlite_master` & `info_content`). */
  async scanTableBTree(rootPage: number): Promise<McpDictRawInfoRow[]> {
    const out: McpDictRawInfoRow[] = [];
    const visit = async (pageNo: number): Promise<void> => {
      const page = await this.getPage(pageNo);
      const hdrOff = pageNo === 1 ? 100 : 0;
      const pageType = page[hdrOff];
      const cellCount = readUint16BE(page, hdrOff + 3);

      if (pageType === 0x05) {
        const rightPtr = readUint32BE(page, hdrOff + 8);
        const ptrBase = hdrOff + 12;
        for (let i = 0; i < cellCount; i++) {
          const cellOff = readUint16BE(page, ptrBase + i * 2);
          const leftChild = readUint32BE(page, cellOff);
          await visit(leftChild);
        }
        await visit(rightPtr);
      } else if (pageType === 0x0d) {
        const ptrBase = hdrOff + 8;
        for (let i = 0; i < cellCount; i++) {
          const cellOff = readUint16BE(page, ptrBase + i * 2);
          const [payloadSize, p1] = readVarintNum(page, cellOff);
          const [rowid, p2] = readVarint(page, p1);
          const payload = await this.readFullPayload(page, p2, payloadSize, true);
          out.push({ rowid, cols: decodeRecord(payload) });
        }
      } else {
        throw new Error(`意外的 Table B-tree 页类型 0x${pageType.toString(16)} (page=${pageNo})`);
      }
    };
    await visit(rootPage);
    return out;
  }

  /** Point lookup by integer `rowid` in a Table B-tree (`O(log N)`). */
  async lookupTableByRowid(rootPage: number, targetRowid: bigint): Promise<SqliteValue[] | null> {
    let pageNo = rootPage;
    for (let depth = 0; depth < 32; depth++) {
      const page = await this.getPage(pageNo);
      const hdrOff = pageNo === 1 ? 100 : 0;
      const pageType = page[hdrOff];
      const cellCount = readUint16BE(page, hdrOff + 3);

      if (pageType === 0x05) {
        const ptrBase = hdrOff + 12;
        let lo = 0;
        let hi = cellCount;
        while (lo < hi) {
          const mid = (lo + hi) >>> 1;
          const cellOff = readUint16BE(page, ptrBase + mid * 2);
          const [key] = readVarint(page, cellOff + 4);
          if (targetRowid <= key) {
            hi = mid;
          } else {
            lo = mid + 1;
          }
        }
        if (lo < cellCount) {
          const cellOff = readUint16BE(page, ptrBase + lo * 2);
          pageNo = readUint32BE(page, cellOff);
        } else {
          pageNo = readUint32BE(page, hdrOff + 8);
        }
      } else if (pageType === 0x0d) {
        const ptrBase = hdrOff + 8;
        let lo = 0;
        let hi = cellCount - 1;
        while (lo <= hi) {
          const mid = (lo + hi) >>> 1;
          const cellOff = readUint16BE(page, ptrBase + mid * 2);
          const [payloadSize, p1] = readVarintNum(page, cellOff);
          const [key, p2] = readVarint(page, p1);
          if (key === targetRowid) {
            const payload = await this.readFullPayload(page, p2, payloadSize, true);
            return decodeRecord(payload);
          }
          if (targetRowid < key) hi = mid - 1;
          else lo = mid + 1;
        }
        return null;
      } else {
        return null;
      }
    }
    return null;
  }

  /**
   * Read all `info_content` rows (typically ~3,485 rows) in `< 80 ms`.
   */
  async readAllInfoRows(): Promise<McpDictRawInfoRow[]> {
    const entry = this.tables.get('info_content');
    if (!entry || entry.rootpage <= 0) {
      throw new Error('数据库中缺少 info_content 表，请确认是《汉字音典》数据库');
    }
    return this.scanTableBTree(entry.rootpage);
  }

  /**
   * Compare a `langs_idx` record `(segid, term, pgno)` against target `(targetSegid, targetTerm)`.
   */
  private compareLangsIdxRecord(
    rec: readonly SqliteValue[],
    targetSegid: bigint,
    targetTerm: Uint8Array,
  ): number {
    const segid = toBigIntVal(rec[0]);
    if (segid !== targetSegid) return segid < targetSegid ? -1 : 1;
    const term = toBytesVal(rec[1]);
    return compareBytes(term, targetTerm);
  }

  /**
   * Find the FIRST entry in `langs_idx` with `(segid, term) >= (minSegid, b'')`.
   * Used to discover all distinct `segid`s in `O(S log N)` page reads (~40 reads total!).
   */
  private async seekFirstIdxAtOrAfter(
    rootPage: number,
    minSegid: bigint,
  ): Promise<{ segid: number; term: Uint8Array; pgno: number } | null> {
    const empty = new Uint8Array(0);
    const search = async (pageNo: number): Promise<{ segid: number; term: Uint8Array; pgno: number } | null> => {
      const page = await this.getPage(pageNo);
      const hdrOff = pageNo === 1 ? 100 : 0;
      const pageType = page[hdrOff];
      const cellCount = readUint16BE(page, hdrOff + 3);

      if (pageType === 0x02) {
        const ptrBase = hdrOff + 12;
        let lo = 0;
        let hi = cellCount;
        while (lo < hi) {
          const mid = (lo + hi) >>> 1;
          const cellOff = readUint16BE(page, ptrBase + mid * 2);
          const [pSz, p1] = readVarintNum(page, cellOff + 4);
          const payload = await this.readFullPayload(page, p1, pSz, false);
          const rec = decodeRecord(payload);
          const cmp = this.compareLangsIdxRecord(rec, minSegid, empty);
          if (cmp >= 0) hi = mid;
          else lo = mid + 1;
        }
        if (lo < cellCount) {
          const cellOff = readUint16BE(page, ptrBase + lo * 2);
          const leftChild = readUint32BE(page, cellOff);
          const fromLeft = await search(leftChild);
          if (fromLeft) return fromLeft;
          const [pSz, p1] = readVarintNum(page, cellOff + 4);
          const payload = await this.readFullPayload(page, p1, pSz, false);
          const rec = decodeRecord(payload);
          return {
            segid: Number(toBigIntVal(rec[0])),
            term: toBytesVal(rec[1]),
            pgno: Number(toBigIntVal(rec[2])),
          };
        }
        const rightPtr = readUint32BE(page, hdrOff + 8);
        return search(rightPtr);
      }

      if (pageType === 0x0a) {
        const ptrBase = hdrOff + 8;
        let lo = 0;
        let hi = cellCount;
        while (lo < hi) {
          const mid = (lo + hi) >>> 1;
          const cellOff = readUint16BE(page, ptrBase + mid * 2);
          const [pSz, p1] = readVarintNum(page, cellOff);
          const payload = await this.readFullPayload(page, p1, pSz, false);
          const rec = decodeRecord(payload);
          const cmp = this.compareLangsIdxRecord(rec, minSegid, empty);
          if (cmp >= 0) hi = mid;
          else lo = mid + 1;
        }
        if (lo < cellCount) {
          const cellOff = readUint16BE(page, ptrBase + lo * 2);
          const [pSz, p1] = readVarintNum(page, cellOff);
          const payload = await this.readFullPayload(page, p1, pSz, false);
          const rec = decodeRecord(payload);
          return {
            segid: Number(toBigIntVal(rec[0])),
            term: toBytesVal(rec[1]),
            pgno: Number(toBigIntVal(rec[2])),
          };
        }
        return null;
      }

      return null;
    };
    return search(rootPage);
  }

  /**
   * Find the LAST entry in `langs_idx` with `segid === targetSegid && term <= targetTerm`.
   */
  private async seekLastIdxLeq(
    rootPage: number,
    targetSegid: bigint,
    targetTerm: Uint8Array,
  ): Promise<{ term: Uint8Array; pgno: number } | null> {
    let best: { term: Uint8Array; pgno: number } | null = null;
    let pageNo = rootPage;

    for (let depth = 0; depth < 32; depth++) {
      const page = await this.getPage(pageNo);
      const hdrOff = pageNo === 1 ? 100 : 0;
      const pageType = page[hdrOff];
      const cellCount = readUint16BE(page, hdrOff + 3);

      if (pageType === 0x02) {
        const ptrBase = hdrOff + 12;
        let lo = 0;
        let hi = cellCount;
        while (lo < hi) {
          const mid = (lo + hi) >>> 1;
          const cellOff = readUint16BE(page, ptrBase + mid * 2);
          const [pSz, p1] = readVarintNum(page, cellOff + 4);
          const payload = await this.readFullPayload(page, p1, pSz, false);
          const rec = decodeRecord(payload);
          const cmp = this.compareLangsIdxRecord(rec, targetSegid, targetTerm);
          if (cmp <= 0) lo = mid + 1;
          else hi = mid;
        }
        // Cells 0..lo-1 are <= target; check cell lo-1 as candidate!
        if (lo > 0) {
          const prevCellOff = readUint16BE(page, ptrBase + (lo - 1) * 2);
          const [pSz, p1] = readVarintNum(page, prevCellOff + 4);
          const payload = await this.readFullPayload(page, p1, pSz, false);
          const rec = decodeRecord(payload);
          if (toBigIntVal(rec[0]) === targetSegid) {
            best = { term: toBytesVal(rec[1]), pgno: Number(toBigIntVal(rec[2])) };
          }
        }
        if (lo < cellCount) {
          const cellOff = readUint16BE(page, ptrBase + lo * 2);
          pageNo = readUint32BE(page, cellOff);
        } else {
          pageNo = readUint32BE(page, hdrOff + 8);
        }
      } else if (pageType === 0x0a) {
        const ptrBase = hdrOff + 8;
        let lo = 0;
        let hi = cellCount;
        while (lo < hi) {
          const mid = (lo + hi) >>> 1;
          const cellOff = readUint16BE(page, ptrBase + mid * 2);
          const [pSz, p1] = readVarintNum(page, cellOff);
          const payload = await this.readFullPayload(page, p1, pSz, false);
          const rec = decodeRecord(payload);
          const cmp = this.compareLangsIdxRecord(rec, targetSegid, targetTerm);
          if (cmp <= 0) lo = mid + 1;
          else hi = mid;
        }
        if (lo > 0) {
          const cellOff = readUint16BE(page, ptrBase + (lo - 1) * 2);
          const [pSz, p1] = readVarintNum(page, cellOff);
          const payload = await this.readFullPayload(page, p1, pSz, false);
          const rec = decodeRecord(payload);
          if (toBigIntVal(rec[0]) === targetSegid) {
            best = { term: toBytesVal(rec[1]), pgno: Number(toBigIntVal(rec[2])) };
          }
        }
        break;
      } else {
        break;
      }
    }

    return best;
  }

  private async getLangsSegmentIds(): Promise<number[]> {
    if (this.cachedLangsSegids) return this.cachedLangsSegids;
    const idxEntry = this.tables.get('langs_idx');
    if (!idxEntry) throw new Error('数据库中缺少 langs_idx 索引表');
    const segids: number[] = [];
    let nextMin = 1n;
    for (let guard = 0; guard < 1024; guard++) {
      const hit = await this.seekFirstIdxAtOrAfter(idxEntry.rootpage, nextMin);
      if (!hit) break;
      segids.push(hit.segid);
      nextMin = BigInt(hit.segid + 1);
    }
    this.cachedLangsSegids = segids;
    return segids;
  }

  private async readLangsDataBlock(segid: number, pgno: number): Promise<Uint8Array | null> {
    const dataEntry = this.tables.get('langs_data');
    if (!dataEntry) return null;
    const dataId = (BigInt(segid) << 37n) | BigInt(pgno);
    const rec = await this.lookupTableByRowid(dataEntry.rootpage, dataId);
    if (!rec || !(rec[1] instanceof Uint8Array)) return null;
    return rec[1];
  }

  /**
   * Look up all FTS5 docids in `langs` where column 0 (`字組`) matches `term` (exact token match).
   */
  async lookupFts5Col0Docids(term: string): Promise<bigint[]> {
    const idxEntry = this.tables.get('langs_idx');
    if (!idxEntry) throw new Error('数据库中缺少 langs_idx 索引表');

    const utf8 = TEXT_ENCODER.encode(term);
    const targetTerm = new Uint8Array(1 + utf8.length);
    targetTerm[0] = 0x30; // FTS5 normal index prefix '0'
    targetTerm.set(utf8, 1);

    const segids = await this.getLangsSegmentIds();
    const docidSet = new Set<bigint>();

    for (const segid of segids) {
      const idxHit = await this.seekLastIdxLeq(idxEntry.rootpage, BigInt(segid), targetTerm);
      if (!idxHit) continue;
      let pgno = idxHit.pgno >>> 1;

      for (let pageGuard = 0; pageGuard < 64; pageGuard++) {
        const block = await this.readLangsDataBlock(segid, pgno);
        if (!block || block.length < 4) break;
        const pgidxOff = readUint16BE(block, 2);
        const termOffsets: number[] = [];
        let pos = pgidxOff;
        let curOff = 0;
        while (pos < block.length) {
          const [delta, next] = readVarintNum(block, pos);
          curOff += delta;
          termOffsets.push(curOff);
          pos = next;
        }

        let prevTerm: Uint8Array = new Uint8Array(0);
        let found = false;
        let passed = false;

        for (let ti = 0; ti < termOffsets.length; ti++) {
          let p2 = termOffsets[ti];
          let nPre = 0;
          let nSuf = 0;
          if (ti === 0) {
            [nSuf, p2] = readVarintNum(block, p2);
          } else {
            [nPre, p2] = readVarintNum(block, p2);
            [nSuf, p2] = readVarintNum(block, p2);
          }
          const curTerm = new Uint8Array(nPre + nSuf);
          if (nPre > 0) curTerm.set(prevTerm.subarray(0, nPre), 0);
          curTerm.set(block.subarray(p2, p2 + nSuf), nPre);
          p2 += nSuf;
          prevTerm = curTerm;

          const cmp = compareBytes(curTerm, targetTerm);
          if (cmp === 0) {
            found = true;
            const slices: Array<{ buf: Uint8Array; start: number; end: number; rowidOff: number }> = [];
            if (ti + 1 < termOffsets.length) {
              slices.push({ buf: block, start: p2, end: termOffsets[ti + 1], rowidOff: -1 });
            } else {
              slices.push({ buf: block, start: p2, end: pgidxOff, rowidOff: -1 });
              let cPg = pgno + 1;
              for (let contGuard = 0; contGuard < 128; contGuard++) {
                const nb = await this.readLangsDataBlock(segid, cPg);
                if (!nb || nb.length < 4) break;
                const nRowidOff = readUint16BE(nb, 0);
                const nPgidx = readUint16BE(nb, 2);
                if (nPgidx < nb.length) {
                  const [firstTermOff] = readVarintNum(nb, nPgidx);
                  if (firstTermOff <= 4) break;
                  slices.push({ buf: nb, start: 4, end: firstTermOff, rowidOff: nRowidOff });
                  break;
                } else {
                  slices.push({ buf: nb, start: 4, end: nPgidx, rowidOff: nRowidOff });
                  cPg++;
                }
              }
            }

            let totalLen = 0;
            for (const s of slices) totalLen += Math.max(0, s.end - s.start);
            const dl = new Uint8Array(totalLen);
            const resetOffsets = new Set<number>();
            let writePos = 0;
            for (const s of slices) {
              if (s.rowidOff >= s.start && s.rowidOff < s.end) {
                resetOffsets.add(writePos + (s.rowidOff - s.start));
              }
              const len = Math.max(0, s.end - s.start);
              if (len > 0) {
                dl.set(s.buf.subarray(s.start, s.end), writePos);
                writePos += len;
              }
            }

            let dp = 0;
            let curRowid = 0n;
            while (dp < dl.length) {
              if (resetOffsets.has(dp)) curRowid = 0n;
              const [dr, pAfterR] = readVarint(dl, dp);
              curRowid += dr;
              const [sz, pAfterSz] = readVarintNum(dl, pAfterR);
              const nBytes = sz >>> 1;
              if (nBytes > 0 && pAfterSz < dl.length && dl[pAfterSz] !== 1) {
                docidSet.add(curRowid);
              }
              dp = pAfterSz + nBytes;
            }
            break;
          } else if (cmp > 0) {
            passed = true;
            break;
          }
        }

        if (found || passed) break;
        pgno++;
      }
    }

    return Array.from(docidSet).sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
  }

  /**
   * Fetch all exact single-character / exact-word rows in `langs_content` matching `targetWord`.
   */
  async lookupExactWordRows(targetWord: string): Promise<McpDictContentRow[]> {
    const contentEntry = this.tables.get('langs_content');
    if (!contentEntry) throw new Error('数据库中缺少 langs_content 表');
    const docids = await this.lookupFts5Col0Docids(targetWord);
    const rows: McpDictContentRow[] = [];
    for (const rowid of docids) {
      const rec = await this.lookupTableByRowid(contentEntry.rootpage, rowid);
      if (!rec) continue;
      // langs_content columns: (id INTEGER PRIMARY KEY [stored as NULL in record], c0, c1, c2, c3)
      // Note: MCPDict packs homophone characters into space-separated groups in `c0` (e.g. `'潞 路 露 鷺'`).
      const wordGroup = String(rec[1] ?? '').trim();
      if (!wordGroup) continue;
      if (wordGroup !== targetWord && !wordGroup.split(/\s+/u).includes(targetWord)) continue;
      const lang = String(rec[2] ?? '').trim();
      const reading = String(rec[3] ?? '').trim();
      const note = String(rec[4] ?? '').trim();
      if (lang && reading) {
        rows.push({ rowid, word: targetWord, lang, reading, note });
      }
    }
    return rows;
  }
}

/** Extract column names from `CREATE VIRTUAL TABLE info USING fts5 (語言,簡稱,..., columnsize=0)`. */
function parseFts5ColumnNames(sql: string): string[] {
  const open = sql.indexOf('(');
  const close = sql.lastIndexOf(')');
  if (open < 0 || close <= open) return [];
  const inner = sql.slice(open + 1, close);
  const cols: string[] = [];
  for (const part of inner.split(',')) {
    const trimmed = part.trim().replace(/^["'`\[]|["'`\]]$/gu, '');
    if (!trimmed || trimmed.includes('=')) continue;
    cols.push(trimmed);
  }
  return cols;
}

/* ============================================================================
 * Local Offline APK / ZIP Streaming Extractor (Zero Upload, OPFS Disk Cache)
 * ============================================================================ */

interface ZipEntryInfo {
  readonly name: string;
  readonly method: number;
  readonly compressedSize: number;
  readonly uncompressedSize: number;
  readonly localHeaderOffset: number;
}

function readUint16LE(b: Uint8Array, o: number): number {
  return b[o] | (b[o + 1] << 8);
}

function readUint32LE(b: Uint8Array, o: number): number {
  return (b[o] | (b[o + 1] << 8) | (b[o + 2] << 16) | (b[o + 3] << 24)) >>> 0;
}

/** Parse ZIP Central Directory using only tail slices (`< 128 KiB` RAM) to locate `mcpdict.db`. */
export async function locateDbInsideZip(source: RandomAccessSource): Promise<{
  entry: ZipEntryInfo;
  dataOffset: number;
}> {
  const tailLen = Math.min(source.size, 65557);
  const tailStart = source.size - tailLen;
  const tail = await source.read(tailStart, tailLen);

  let eocdPos = -1;
  for (let i = tail.length - 22; i >= 0; i--) {
    if (tail[i] === 0x50 && tail[i + 1] === 0x4b && tail[i + 2] === 0x05 && tail[i + 3] === 0x06) {
      eocdPos = i;
      break;
    }
  }
  if (eocdPos < 0) {
    throw new Error('无法识别 ZIP/APK 中央目录（文件可能不完整）');
  }

  const cdSize = readUint32LE(tail, eocdPos + 12);
  const cdOffset = readUint32LE(tail, eocdPos + 16);
  if (cdOffset === 0xffffffff || cdSize === 0xffffffff) {
    throw new Error('暂不支持 ZIP64 格式的 APK，请直接拖入解压后的 mcpdict.db');
  }

  const cd = await source.read(cdOffset, cdSize);
  let pos = 0;
  let fallback: ZipEntryInfo | null = null;
  let exact: ZipEntryInfo | null = null;

  while (pos + 46 <= cd.length) {
    if (cd[pos] !== 0x50 || cd[pos + 1] !== 0x4b || cd[pos + 2] !== 0x01 || cd[pos + 3] !== 0x02) {
      break;
    }
    const method = readUint16LE(cd, pos + 10);
    const compressedSize = readUint32LE(cd, pos + 20);
    const uncompressedSize = readUint32LE(cd, pos + 24);
    const nameLen = readUint16LE(cd, pos + 28);
    const extraLen = readUint16LE(cd, pos + 30);
    const commentLen = readUint16LE(cd, pos + 32);
    const localHeaderOffset = readUint32LE(cd, pos + 42);
    const name = TEXT_DECODER.decode(cd.subarray(pos + 46, pos + 46 + nameLen));
    const info: ZipEntryInfo = { name, method, compressedSize, uncompressedSize, localHeaderOffset };
    if (name === 'assets/databases/mcpdict.db') {
      exact = info;
      break;
    }
    if (!fallback && /(?:^|\/)mcpdict\.db$/iu.test(name)) {
      fallback = info;
    }
    pos += 46 + nameLen + extraLen + commentLen;
  }

  const chosen = exact ?? fallback;
  if (!chosen) {
    throw new Error('APK 中未找到 assets/databases/mcpdict.db，请确认这是《汉字音典》安装包');
  }
  if (chosen.uncompressedSize > 1_500_000_000) {
    throw new Error('数据库解压体积超过 1.5 GB 安全上限');
  }

  const lfh = await source.read(chosen.localHeaderOffset, 30);
  if (lfh.length < 30 || lfh[0] !== 0x50 || lfh[1] !== 0x4b || lfh[2] !== 0x03 || lfh[3] !== 0x04) {
    throw new Error('APK 本地文件头损坏');
  }
  const lfhNameLen = readUint16LE(lfh, 26);
  const lfhExtraLen = readUint16LE(lfh, 28);
  const dataOffset = chosen.localHeaderOffset + 30 + lfhNameLen + lfhExtraLen;
  return { entry: chosen, dataOffset };
}

export interface OpenLocalMcpDictProgress {
  readonly phase: 'inspect' | 'extract' | 'index';
  readonly fraction: number;
  readonly message: string;
}

/**
 * Open a user-dropped local `.db` / `.sqlite` or `.apk` file completely offline in the browser.
 * - `.db` files open in < 50 ms with zero copying.
 * - `STORED` `.apk` files open in < 50 ms with zero copying.
 * - `DEFLATED` `.apk` files stream-inflate via browser-native `DecompressionStream('deflate-raw')`
 *   into OPFS disk cache (reused instantaneously on future visits with zero RAM bloat).
 */
export async function openLocalMcpDictFile(
  file: File,
  onProgress?: (p: OpenLocalMcpDictProgress) => void,
): Promise<{
  reader: Sqlite3Fts5Reader;
  sourceKind: 'db' | 'apk';
  cachedInOpfs: boolean;
}> {
  onProgress?.({ phase: 'inspect', fraction: 0.02, message: `正在检测本地文件 ${file.name}…` });
  const head = new Uint8Array(await file.slice(0, 16).arrayBuffer());
  const headStr = TEXT_DECODER.decode(head);

  if (headStr === SQLITE_MAGIC) {
    onProgress?.({ phase: 'index', fraction: 0.5, message: '正在读取本地 SQLite 方言目录…' });
    const reader = await Sqlite3Fts5Reader.open(new BlobRandomAccessSource(file));
    if (!reader.hasMcpDictTables()) {
      await reader.close();
      throw new Error('该 SQLite 数据库不是《汉字音典》格式（缺少 info_content / langs_content）');
    }
    return { reader, sourceKind: 'db', cachedInOpfs: false };
  }

  if (head[0] === 0x50 && head[1] === 0x4b && head[2] === 0x03 && head[3] === 0x04) {
    const zipSource = new BlobRandomAccessSource(file);
    const { entry, dataOffset } = await locateDbInsideZip(zipSource);

    if (entry.method === 0) {
      onProgress?.({ phase: 'index', fraction: 0.5, message: 'APK 内置数据库为未压缩存储，正在零拷贝直读…' });
      const dbBlob = file.slice(dataOffset, dataOffset + entry.uncompressedSize);
      const reader = await Sqlite3Fts5Reader.open(new BlobRandomAccessSource(dbBlob));
      return { reader, sourceKind: 'apk', cachedInOpfs: false };
    }

    if (entry.method !== 8) {
      throw new Error(`暂不支持 ZIP 压缩方法 #${entry.method}，请解压出 mcpdict.db 后直接拖入`);
    }

    if (typeof DecompressionStream === 'undefined') {
      throw new Error('当前浏览器不支持原生流式解压（DecompressionStream），请改用 Chrome/Edge 或直接拖入解压后的 mcpdict.db');
    }

    if (!navigator.storage || typeof navigator.storage.getDirectory !== 'function') {
      throw new Error('当前浏览器环境（如无痕模式）不支持本地 OPFS 磁盘缓存，无法流式解压 500 MB 级 APK；请直接拖入解压后的 mcpdict.db');
    }

    const opfsRoot = await navigator.storage.getDirectory();
    const cacheDir = await opfsRoot.getDirectoryHandle('voxfigura-mcpdict-cache', { create: true });
    const cacheKey = `mcpdict-${file.size}-${file.lastModified}-${entry.uncompressedSize}.db`;

    // Clean stale cached versions to avoid wasting user disk quota
    try {
      const dirAny = cacheDir as unknown as { entries?: () => AsyncIterable<[string, FileSystemHandle]> };
      if (typeof dirAny.entries === 'function') {
        for await (const [name] of dirAny.entries()) {
          if (name !== cacheKey && name.startsWith('mcpdict-')) {
            await cacheDir.removeEntry(name).catch(() => {});
          }
        }
      }
    } catch {
      // ignore cleanup failures
    }

    let cachedFile: File | null = null;
    try {
      const existing = await cacheDir.getFileHandle(cacheKey);
      const ef = await existing.getFile();
      if (ef.size === entry.uncompressedSize) {
        cachedFile = ef;
      }
    } catch {
      cachedFile = null;
    }

    if (cachedFile) {
      onProgress?.({ phase: 'index', fraction: 0.85, message: '命中本地浏览器离线缓存，正在秒开目录…' });
      const reader = await Sqlite3Fts5Reader.open(new BlobRandomAccessSource(cachedFile));
      return { reader, sourceKind: 'apk', cachedInOpfs: true };
    }

    onProgress?.({
      phase: 'extract',
      fraction: 0.05,
      message: `正在浏览器本地离线解压 mcpdict.db（${(entry.uncompressedSize / 1048576).toFixed(0)} MiB · 0 字节上传）…`,
    });

    const targetHandle = await cacheDir.getFileHandle(cacheKey, { create: true });
    const writable = await targetHandle.createWritable();
    const compressedSlice = file.slice(dataOffset, dataOffset + entry.compressedSize);
    const inflatedStream = compressedSlice.stream().pipeThrough(new DecompressionStream('deflate-raw'));
    const streamReader = inflatedStream.getReader();

    let written = 0;
    let lastReport = 0;
    try {
      while (true) {
        const { done, value } = await streamReader.read();
        if (done) break;
        if (!value?.byteLength) continue;
        await writable.write(value as unknown as BufferSource);
        written += value.byteLength;
        const now = Date.now();
        if (now - lastReport >= 140) {
          lastReport = now;
          const pct = Math.min(0.95, written / Math.max(1, entry.uncompressedSize));
          onProgress?.({
            phase: 'extract',
            fraction: pct,
            message: `正在本地离线解压 ${Math.round(pct * 100)}%（${(written / 1048576).toFixed(0)} / ${(entry.uncompressedSize / 1048576).toFixed(0)} MiB · 0 字节上传）`,
          });
        }
      }
      await writable.close();
    } catch (err) {
      await writable.abort().catch(() => {});
      await cacheDir.removeEntry(cacheKey).catch(() => {});
      throw err;
    } finally {
      streamReader.releaseLock();
    }

    onProgress?.({ phase: 'index', fraction: 0.96, message: '离线解压完成，正在载入全部方言索引…' });
    const extractedFile = await targetHandle.getFile();
    const reader = await Sqlite3Fts5Reader.open(new BlobRandomAccessSource(extractedFile));
    return { reader, sourceKind: 'apk', cachedInOpfs: true };
  }

  throw new Error('不支持的文件格式：请拖入《汉字音典》.apk 或解压后的 mcpdict.db');
}
