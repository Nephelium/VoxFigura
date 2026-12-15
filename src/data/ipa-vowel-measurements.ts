import { normalizedPhone, stripIpaToneDiacritics } from '@/data/ipa-segments';

export type VowelReferenceMode = 'transfer' | 'recorded';
export interface RecordedVowelFormants {
  id: string;
  symbol: string;
  f1: number;
  f2: number;
  f3?: number;
  frames: number;
  core_start_s: number;
  core_end_s: number;
  nasal?: boolean;
  nasal_port_cm2?: number;
}

interface VowelOmission {
  id: string;
  symbol?: string;
  code?: 'missing_annotation' | 'missing_track' | 'missing_peaks';
  reason?: string;
}

interface VowelMeasurements {
  records: RecordedVowelFormants[];
  omitted: VowelOmission[];
  speaker?: string;
  section_count?: number;
  method?: string;
  source_geometry?: string;
  anatomy_adaptation?: 'none' | 'native_landmarks';
}

export const CENTRAL_OPEN_UNROUNDED_KEY = 'ᴀ';
export const CENTRAL_OPEN_UNROUNDED_LABEL = 'ᴀ(ä)';

const ROUNDED_VOWEL_BASES = new Set([
  'y', 'ʏ', 'ø', 'œ', 'ɶ', 'ʉ', 'ɵ', 'ɞ', 'u', 'ʊ', 'o', 'ɔ', 'ɒ', 'ʮ', 'ʯ',
]);

function stripCentralAliasSuffix(raw: string): string {
  return raw.trim().replace(/\(\s*(?:a\u0308|ä)\s*\)/gu, '');
}

export const vowelSymbolKey = (symbol: string): string => {
  const cleaned = normalizedPhone(stripIpaToneDiacritics(stripCentralAliasSuffix(symbol))).normalize('NFD');
  const hasNasal = cleaned.includes('\u0303');
  const withoutNasal = cleaned.replaceAll('\u0303', '');
  if (withoutNasal === 'ᴀ' || withoutNasal === 'a\u0308') {
    return hasNasal ? `${CENTRAL_OPEN_UNROUNDED_KEY}\u0303` : CENTRAL_OPEN_UNROUNDED_KEY;
  }
  return cleaned.normalize('NFC');
};

export function formatVowelChartLabel(symbol: string): string {
  const trimmed = symbol.trim();
  if (!trimmed) return '';
  const key = vowelSymbolKey(trimmed);
  if (key === CENTRAL_OPEN_UNROUNDED_KEY) return CENTRAL_OPEN_UNROUNDED_LABEL;
  if (key === `${CENTRAL_OPEN_UNROUNDED_KEY}\u0303`) return 'ᴀ̃(ä̃)';
  return trimmed;
}

export function isRoundedVowelSymbol(symbol: string): boolean {
  const nfd = normalizedPhone(stripCentralAliasSuffix(symbol)).normalize('NFD');
  // Explicit rounding/unrounding diacritics take precedence over base vowel
  const hasLessRounded = nfd.includes('\u031C') || symbol.includes('˒');
  const hasMoreRounded = nfd.includes('\u0339') || nfd.includes('ʷ') || symbol.includes('˓');
  if (hasMoreRounded && !hasLessRounded) return true;
  if (hasLessRounded && !hasMoreRounded) return false;
  const base = Array.from(nfd.replace(/[\p{M}ʰʱʷʲˠˤ˞ʼⁿˡːˑ˘˔˕˖˗˓˒]/gu, ''))[0] ?? '';
  return ROUNDED_VOWEL_BASES.has(base);
}

export const VOWEL_ROUNDING_COLORS = {
  light: {
    unroundedRgb: '14, 165, 233',
    unroundedHex: '#0ea5e9',
    unroundedText: '#075985',
    roundedRgb: '147, 51, 234',
    roundedHex: '#9333ea',
    roundedText: '#6b21a8',
  },
  dark: {
    unroundedRgb: '56, 189, 248',
    unroundedHex: '#38bdf8',
    unroundedText: '#e0f2fe',
    roundedRgb: '192, 132, 252',
    roundedHex: '#c084fc',
    roundedText: '#f3e8ff',
  },
} as const;

/** Normalized radial stops [offset, relativeAlpha] sampling exp(-5.2 * r^2) for a clean, airy Gaussian peak */
export const VOWEL_GAUSSIAN_STOPS: ReadonlyArray<readonly [number, number]> = [
  [0.0, 1.0],
  [0.2, 0.81],
  [0.42, 0.4],
  [0.66, 0.11],
  [0.86, 0.02],
  [1.0, 0.0],
];

const database = new Map<string, Promise<VowelMeasurements>>();
export function loadVowelMeasurements(mode: VowelReferenceMode, speaker: string) {
  const key = mode === 'recorded' ? mode : mode + ':' + speaker;
  const prior = database.get(key);
  if (prior) return prior;
  const result = (async () => {
    let content: Partial<VowelMeasurements>;
    if (__APP_STATIC_WEB__) {
      const { browserModelBytes } = await import('./browser-models');
      const id = mode === 'recorded' ? 'formants-recorded' : 'formants-transfer-' + speaker;
      content = JSON.parse(new TextDecoder().decode(await browserModelBytes(id)));
    } else {
      const query = new URLSearchParams({ source: mode });
      if (mode === 'transfer') query.set('speaker', speaker);
      const response = await fetch('/api/models/ipa-references/vowel-formants?' + query, {
        signal: AbortSignal.timeout(mode === 'transfer' ? 120000 : 8000),
      });
      if (!response.ok) throw new Error(mode === 'transfer' ? '本机 VTL 元音参考不可用' : '本机实录元音测量不可用');
      content = await response.json() as Partial<VowelMeasurements>;
    }
    if (!Array.isArray(content.records)
      || (mode === 'transfer' && (content.speaker !== speaker || content.section_count !== 65 || content.method !== 'vtl-hf-textgrid-core-v1'))) {
      throw new Error('元音参考数据与当前解剖模型不匹配');
    }
    return {
      ...content,
      records: content.records.filter(point => typeof point.symbol === 'string' && typeof point.id === 'string'
        && Number.isFinite(point.f1) && Number.isFinite(point.f2) && point.f1 > 0 && point.f2 > point.f1
        && Number.isSafeInteger(point.frames) && point.frames >= 4
        && Number.isFinite(point.core_start_s) && Number.isFinite(point.core_end_s)
        && point.core_start_s >= 0 && point.core_end_s > point.core_start_s),
      omitted: Array.isArray(content.omitted) ? content.omitted : [],
    };
  })().catch(error => { database.delete(key); throw error; });
  database.set(key, result);
  return result;
}

export async function loadRecordedVowelFormants() {
  return (await loadVowelMeasurements('recorded', '')).records;
}

export async function measureSavedVowelPoses(speaker: string, poses: {
  symbol: string; params: number[]; lip_width: number; larynx_height: number;
  manual_root: boolean; tongue_shape: number[]; lip_shape: number[];
}[], signal: AbortSignal) {
  if (__APP_STATIC_WEB__) throw new Error('纯网页静态版暂不支持实时重算构型共振峰');
  const response = await fetch('/api/models/ipa-references/vowel-poses', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    signal: AbortSignal.any([signal, AbortSignal.timeout(12000)]), body: JSON.stringify({ speaker, poses }),
  });
  if (!response.ok) throw new Error('套装构型峰值未完成');
  const result = await response.json() as {
    speaker: string; section_count: number;
    records: Pick<RecordedVowelFormants, 'symbol' | 'f1' | 'f2' | 'f3' | 'nasal'>[];
    omitted: { symbol: string; code: 'invalid_pose' | 'missing_peaks' }[];
  };
  if (result.speaker !== speaker || result.section_count !== 65) throw new Error('套装构型峰值与当前解剖模型不匹配');
  return result;
}

export interface VowelTrackFrame {
  f1: number;
  f2: number;
  f3?: number;
  nasal?: boolean;
}

export interface VowelTrackMeasurements {
  speaker: string;
  section_count: number;
  fps: number;
  frames: Array<VowelTrackFrame | null>;
}

const trackCache = new Map<string, Promise<VowelTrackMeasurements>>();

export function interpolateVowelTrackAt(
  frames: readonly (VowelTrackFrame | null)[],
  timeSec: number,
  fps = 50,
): VowelTrackFrame | null {
  if (!frames.length || !Number.isFinite(timeSec)) return null;
  const pos = Math.max(0, Math.min(frames.length - 1, timeSec * fps));
  const lo = Math.floor(pos);
  const hi = Math.min(frames.length - 1, Math.ceil(pos));
  const a = frames[lo];
  const b = frames[hi];
  if (a && b) {
    if (lo === hi) return a;
    const t = pos - lo;
    const f3 =
      a.f3 != null && b.f3 != null && Number.isFinite(a.f3) && Number.isFinite(b.f3)
        ? a.f3 + (b.f3 - a.f3) * t
        : (t < 0.5 ? a.f3 : b.f3);
    return {
      f1: a.f1 + (b.f1 - a.f1) * t,
      f2: a.f2 + (b.f2 - a.f2) * t,
      ...(f3 != null ? { f3 } : {}),
      nasal: t < 0.5 ? a.nasal : b.nasal,
    };
  }
  if (a) return a;
  if (b) return b;
  for (let d = 1; d <= 4; d++) {
    if (lo - d >= 0 && frames[lo - d]) return frames[lo - d];
    if (hi + d < frames.length && frames[hi + d]) return frames[hi + d];
  }
  return null;
}

export function measureVowelFormantTrack(
  speaker: string,
  symbol: string,
  cacheId: string,
  rows: readonly (readonly number[])[],
  signal?: AbortSignal,
): Promise<VowelTrackMeasurements> {
  if (__APP_STATIC_WEB__) {
    return Promise.reject(new Error('在线体验版暂不支持服务端动态元音共振峰轨迹测量'));
  }
  const key = `${speaker}:${symbol}:${cacheId}`;
  const existing = trackCache.get(key);
  if (existing) return existing;
  const req = (async () => {
    const response = await fetch('/api/models/ipa-references/vowel-track', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(25000)]) : AbortSignal.timeout(25000),
      body: JSON.stringify({ speaker, symbol, rows }),
    });
    if (!response.ok) throw new Error('动态元音轨迹峰值未完成');
    const data = (await response.json()) as Partial<VowelTrackMeasurements>;
    if (data.speaker !== speaker || data.section_count !== 65 || !Array.isArray(data.frames)) {
      throw new Error('动态元音轨迹与当前解剖模型不匹配');
    }
    return {
      speaker: data.speaker,
      section_count: data.section_count,
      fps: typeof data.fps === 'number' && data.fps > 0 ? data.fps : 50,
      frames: data.frames,
    };
  })().catch((err) => {
    trackCache.delete(key);
    throw err;
  });
  trackCache.set(key, req);
  if (trackCache.size > 48) {
    const firstKey = trackCache.keys().next().value;
    if (firstKey !== undefined) trackCache.delete(firstKey);
  }
  return req;
}

export type VowelAdaptationMode = 'raw' | 'speaker' | 'lobanov';

export interface LogAffineAxis {
  ref_mean: number;
  spk_mean: number;
  slope: number;
}

export interface LobanovAxisStats {
  mu_f1: number;
  sd_f1: number;
  mu_f2: number;
  sd_f2: number;
}

export interface SpeakerVowelSpace {
  ok: true;
  speaker_hash: string;
  is_default_speaker: boolean;
  median_f0_hz: number;
  anchors: Record<string, { f1: number; f2: number; f3: number }>;
  baseline_anchors: Record<string, { f1: number; f2: number; f3: number }>;
  scale_ratio: { f1: number; f2: number };
  log_affine: { f1: LogAffineAxis; f2: LogAffineAxis };
  lobanov_spk: LobanovAxisStats;
  lobanov_ref: LobanovAxisStats;
  cached?: boolean;
}

const speakerSpaceCache = new Map<string, Promise<SpeakerVowelSpace>>();

function fingerprintSpeakerWavB64(b64: string): string {
  const len = b64.length;
  const mid = len >> 1;
  // Combine FNV-1a sampled hash across the payload with head/mid/tail slices so distinct WAVs with identical headers never collide.
  let h = 0x811c9dc5;
  const step = Math.max(1, Math.floor(len / 512));
  for (let i = 0; i < len; i += step) {
    h ^= b64.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return `${len}:${h.toString(16)}:${b64.slice(44, 68)}:${b64.slice(mid, mid + 24)}:${b64.slice(Math.max(0, len - 24))}`;
}

export function fetchSpeakerVowelSpace(
  speakerId: string,
  speakerWavBase64?: string | null,
  signal?: AbortSignal,
): Promise<SpeakerVowelSpace> {
  if (__APP_STATIC_WEB__) {
    return Promise.reject(new Error('在线体验版暂不支持服务端声纹元音空间标定'));
  }
  const key = `${speakerId}:${speakerWavBase64 ? fingerprintSpeakerWavB64(speakerWavBase64) : 'default'}`;
  const existing = speakerSpaceCache.get(key);
  if (existing) return existing;
  const req = (async () => {
    const response = await fetch('/api/models/speaker-vowel-space', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(15000)]) : AbortSignal.timeout(15000),
      body: JSON.stringify(
        speakerWavBase64 ? { speaker_wav_base64: speakerWavBase64 } : {},
      ),
    });
    if (!response.ok) throw new Error('声纹元音空间标定暂不可用');
    const data = (await response.json()) as Partial<SpeakerVowelSpace>;
    if (!data.ok || !data.log_affine || !data.lobanov_spk || !data.lobanov_ref) {
      throw new Error('声纹元音空间返回格式无效');
    }
    return data as SpeakerVowelSpace;
  })().catch((err) => {
    speakerSpaceCache.delete(key);
    throw err;
  });
  speakerSpaceCache.set(key, req);
  if (speakerSpaceCache.size > 24) {
    const firstKey = speakerSpaceCache.keys().next().value;
    if (firstKey !== undefined) speakerSpaceCache.delete(firstKey);
  }
  return req;
}

function applyLogAffine(hz: number, axis: LogAffineAxis, minHz: number, maxHz: number): number {
  const safe = Math.max(minHz, hz);
  const out = Math.exp(axis.spk_mean + axis.slope * (Math.log(safe) - axis.ref_mean));
  return Math.max(minHz, Math.min(maxHz, Math.round(out * 10) / 10));
}

/** Adapt a reference vowel point (Hz) to the active neural speaker's acoustic vowel space via log-affine mapping. */
export function adaptVowelPointForSpeaker<T extends { f1: number; f2: number; f3?: number }>(
  pt: T,
  space: SpeakerVowelSpace | null | undefined,
): T {
  if (!space) return pt;
  const f1 = applyLogAffine(pt.f1, space.log_affine.f1, 100, 1250);
  const f2 = Math.max(f1 + 90, applyLogAffine(pt.f2, space.log_affine.f2, 300, 3550));
  const avgScale = 0.5 * (space.scale_ratio.f1 + space.scale_ratio.f2);
  const f3 =
    pt.f3 != null && Number.isFinite(pt.f3)
      ? Math.max(f2 + 150, Math.min(5500, Math.round(pt.f3 * avgScale * 10) / 10))
      : pt.f3;
  return { ...pt, f1, f2, ...(f3 !== undefined ? { f3 } : {}) };
}

/** Lobanov (1971) Z-score normalization: `(F_i - mu_i) / sd_i`. */
export function lobanovNormalizeFormants(
  pt: { f1: number; f2: number },
  stats: LobanovAxisStats,
): { z1: number; z2: number } {
  return {
    z1: (pt.f1 - stats.mu_f1) / Math.max(20, stats.sd_f1),
    z2: (pt.f2 - stats.mu_f2) / Math.max(60, stats.sd_f2),
  };
}

/** Compute Lobanov (mu, sd) directly from a vowel record collection (fallback when speaker space is absent). */
export function computeCollectionLobanovStats(
  records: readonly { f1: number; f2: number }[],
): LobanovAxisStats {
  if (!records.length) {
    return { mu_f1: 500, sd_f1: 165, mu_f2: 1480, sd_f2: 490 };
  }
  const f1s = records.map((r) => r.f1);
  const f2s = records.map((r) => r.f2);
  const mu_f1 = f1s.reduce((a, b) => a + b, 0) / f1s.length;
  const mu_f2 = f2s.reduce((a, b) => a + b, 0) / f2s.length;
  const sd_f1 = Math.max(
    25,
    Math.sqrt(f1s.reduce((a, b) => a + (b - mu_f1) ** 2, 0) / f1s.length),
  );
  const sd_f2 = Math.max(
    80,
    Math.sqrt(f2s.reduce((a, b) => a + (b - mu_f2) ** 2, 0) / f2s.length),
  );
  return { mu_f1, sd_f1, mu_f2, sd_f2 };
}

/** Compute an automatic Hz viewport framing all adapted reference points cleanly with ~12% breathing room. */
export function computeAdaptedVowelViewport(
  records: readonly { f1: number; f2: number }[],
): { f2Hi: number; f2Lo: number; f1Lo: number; f1Hi: number } {
  if (records.length < 3) {
    return { f2Hi: 2450, f2Lo: 450, f1Lo: 180, f1Hi: 860 };
  }
  let minF1 = Infinity, maxF1 = -Infinity, minF2 = Infinity, maxF2 = -Infinity;
  for (const r of records) {
    if (r.f1 < minF1) minF1 = r.f1;
    if (r.f1 > maxF1) maxF1 = r.f1;
    if (r.f2 < minF2) minF2 = r.f2;
    if (r.f2 > maxF2) maxF2 = r.f2;
  }
  const pad1 = Math.max(45, (maxF1 - minF1) * 0.14);
  const pad2 = Math.max(120, (maxF2 - minF2) * 0.12);
  return {
    f1Lo: Math.max(100, Math.floor((minF1 - pad1) / 20) * 20),
    f1Hi: Math.min(1200, Math.ceil((maxF1 + pad1) / 20) * 20),
    f2Lo: Math.max(300, Math.floor((minF2 - pad2) / 50) * 50),
    f2Hi: Math.min(3500, Math.ceil((maxF2 + pad2) / 50) * 50),
  };
}
