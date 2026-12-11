/**
 * Offline, lazily loaded Seoul-M33 strict narrow-IPA Korean pronunciation dictionary.
 *
 * Assets (`public/vocal-tract/assets/ko-mfa-v2/`):
 *  - `0.tsv.gz` .. `f.tsv.gz`: 55,260 pure-Hangul headwords in syllable-aligned
 *    Seoul Corpus M33 strict narrow IPA (43 M33-verified phones).
 *
 * Sources & Licenses (see `manifest.json` & `THIRD_PARTY.md`):
 *  - Korean MFA dictionary v2.0.0a (CC BY 4.0)
 *  - Korean Standard Pronunciation Regulations & Kyubyong/g2pK rules reference (Apache-2.0)
 */
import { normalizeKoreanWord, type KoreanLexicon } from './korean-g2p.ts';

export interface KoreanEntry {
  word: string;
  readings: string[];
  syllables: string[][];
}

const ASSET_BASE = (
  (typeof import.meta !== 'undefined' ? (import.meta as { env?: { BASE_URL?: string } }).env?.BASE_URL : undefined) || '/'
).replace(/\/?$/, '/');
const DIR = `${ASSET_BASE}vocal-tract/assets/ko-mfa-v2/`;
const shardCache = new Map<number, Promise<Map<string, string[]>>>();

export function koreanShard(word: string): number {
  return word.charCodeAt(0) % 16;
}

async function readShardText(index: number): Promise<string> {
  const fname = `${index.toString(16)}.tsv.gz`;
  if (typeof process !== 'undefined' && process.versions?.node) {
    const [{ readFile }, { resolve }, { gunzipSync }] = await Promise.all([
      import('node:fs/promises'),
      import('node:path'),
      import('node:zlib'),
    ]);
    const candidates = [
      resolve(process.cwd(), 'public/vocal-tract/assets/ko-mfa-v2', fname),
      resolve(process.cwd(), 'vocal-tract/assets/ko-mfa-v2', fname),
    ];
    for (const file of candidates) {
      try {
        const buf = await readFile(file);
        return (buf[0] === 31 && buf[1] === 139 ? gunzipSync(buf) : buf).toString('utf8');
      } catch {
        // Try next candidate path.
      }
    }
  }
  const response = await fetch(DIR + fname);
  if (!response.ok) throw Error(`Korean MFA dictionary HTTP ${response.status} (${fname})`);
  const blob = await response.blob();
  const header = new Uint8Array(await blob.slice(0, 2).arrayBuffer());
  return header[0] === 31 && header[1] === 139
    ? await new Response(blob.stream().pipeThrough(new DecompressionStream('gzip'))).text()
    : await blob.text();
}

async function loadKoreanShard(index: number): Promise<Map<string, string[]>> {
  const prior = shardCache.get(index);
  if (prior) return prior;
  const request = (async () => {
    const text = await readShardText(index);
    const rows = new Map<string, string[]>();
    for (const line of text.split(/\r?\n/u)) {
      if (!line) continue;
      const parts = line.split('\t');
      if (parts.length < 2) continue;
      const word = parts[0];
      const readings = parts.slice(1).filter(Boolean);
      if (word && readings.length) rows.set(word, readings);
    }
    return rows;
  })();
  shardCache.set(index, request);
  try {
    return await request;
  } catch (error) {
    shardCache.delete(index);
    throw error;
  }
}

function makeKoreanEntry(word: string, readings: readonly string[]): KoreanEntry {
  return {
    word,
    readings: [...readings],
    syllables: readings.map((r) => r.trim().split(/\s+/u).filter(Boolean)),
  };
}

export async function searchKoreanWords(query: string): Promise<KoreanEntry[]> {
  const word = normalizeKoreanWord(query);
  if (!word) return [];
  const readings = (await loadKoreanShard(koreanShard(word))).get(word);
  return readings ? [makeKoreanEntry(word, readings)] : [];
}

/** Load the full 16-shard Korean dictionary inventory for the Pronunciation Dictionary Manager. */
export async function koreanWordInventory(): Promise<{
  words: string[];
  lookup: (word: string) => KoreanEntry | undefined;
}> {
  const shards = await Promise.all(Array.from({ length: 16 }, (_, i) => loadKoreanShard(i)));
  return {
    words: shards.flatMap((shard) => [...shard.keys()]).sort(),
    lookup(word: string) {
      const clean = normalizeKoreanWord(word);
      if (!clean) return undefined;
      const readings = shards[koreanShard(clean)]?.get(clean);
      return readings ? makeKoreanEntry(clean, readings) : undefined;
    },
  };
}

/**
 * Lazily load only the dictionary shards needed for Hangul runs present in `text`,
 * returning exact word hits and prefix-stem entries for rule-assisted OOV inflection.
 */
export async function koreanReadingsFor(text: string): Promise<KoreanLexicon> {
  const spans = (text.replace(/\[[^\]]*\]|［[^］]*］/gu, ' ').match(/[\uac00-\ud7a3]+/gu) ?? [])
    .map(normalizeKoreanWord)
    .filter(Boolean);
  if (!spans.length) return new Map();

  const shardIndexes = new Set<number>();
  for (const span of spans) {
    shardIndexes.add(koreanShard(span));
  }
  const shards = new Map(
    await Promise.all([...shardIndexes].map(async (idx) => [idx, await loadKoreanShard(idx)] as const)),
  );

  const matches = new Map<string, string[]>();
  for (const span of spans) {
    const shard = shards.get(koreanShard(span));
    if (!shard) continue;
    const direct = shard.get(span);
    if (direct && !matches.has(span)) {
      matches.set(span, direct);
    }
    // Also collect prefix stems (>= 2 chars) so inflected OOV forms inherit lexical tensification.
    const maxPrefix = Math.min(span.length - 1, 16);
    for (let len = maxPrefix; len >= 2; len--) {
      const prefix = span.slice(0, len);
      const hit = shard.get(prefix);
      if (hit && !matches.has(prefix)) {
        matches.set(prefix, hit);
      }
    }
  }
  return matches;
}
