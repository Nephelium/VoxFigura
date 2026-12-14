import { unzipSync, type UnzipFileFilter } from 'fflate';
import { readDialectTable } from './dialect-exchange';
import { isDictionaryIpa, personalEntryForReading } from './pronunciation-dictionaries';
import type { UserLexiconEntry } from './user-lexicon';

export const BAXTER_SAGART_OFFICIAL_URL = 'https://ocbaxtersagart.lsait.lsa.umich.edu/';
export const HISTORICAL_BYOD_NOTICE =
  '本工具仅提供公开语音学转写符号到国际音标的客户端格式转换，VoxFigura 零内置亦不再分发 Baxter–Sagart (2014)、郑张尚芳《上古音系》、Starostin / Tower of Babel 或第三方 Rime/CLDF 词表，与上述原作者、学术机构及出版社（含牛津大学出版社、上海教育出版社等）无任何隶属或背书关系。请确保您对导入词表享有合法使用权，受版权保护词表仅限个人本地学习与研究，切勿对外再分发（含繁简自动扩展副本）。';
export const BAXTER_SAGART_EXTERNAL_NOTICE =
  '仅限个人本地研究导入自用，VoxFigura 未内置原书词表，与原著者及牛津大学出版社无关联，请勿将本词表再次对外分发（含繁简自动扩展副本）。';

export type HistoricalNotationPreset = 'auto' | 'baxter-sagart' | 'zhengzhang' | 'starostin' | 'raw-ipa';

export const HISTORICAL_NOTATION_PRESETS: ReadonlyArray<{ value: HistoricalNotationPreset; label: string }> = [
  { value: 'auto', label: '自动识别记法（推荐）' },
  { value: 'baxter-sagart', label: '白一平–沙加尔记法转换 (BS2014)' },
  { value: 'zhengzhang', label: '郑张尚芳记法转换 (ASCII/-q/-s)' },
  { value: 'starostin', label: '斯塔罗斯金记法转换 (Starostin)' },
  { value: 'raw-ipa', label: '原始 IPA 原样导入' },
];

const MAX_REMOTE_FETCH_BYTES = 15 * 1024 * 1024;
const MAX_ZIP_SINGLE_FILE_BYTES = 25 * 1024 * 1024;
const MAX_ZIP_TOTAL_BYTES = 50 * 1024 * 1024;
const MAX_RIME_LINES = 100_000;
const SYMBOL_PATCH_STORAGE_KEY = 'vocalcut.historicalSymbolPatches.v1';

export interface UnknownSymbolStat {
  symbol: string;
  count: number;
  sampleRaw: string;
}

export interface HistoricalParsedPreview {
  word: string;
  rawOc: string;
  ipa: string;
  altCount: number;
  note: string;
}

export interface HistoricalTableParseResult {
  presetUsed: Exclude<HistoricalNotationPreset, 'auto'>;
  wordCol: number;
  ocCol: number;
  mcCol: number;
  glossCol: number;
  langCol: number;
  rowsScanned: number;
  validReadings: number;
  skippedRows: number;
  expandedVariantChars: number;
  entries: UserLexiconEntry[];
  previewRows: HistoricalParsedPreview[];
  unknownSymbols: UnknownSymbolStat[];
  externalNotice: string;
}

export type BaxterSagartParsedPreview = HistoricalParsedPreview;
export type BaxterSagartParseResult = HistoricalTableParseResult;

const FORBIDDEN_HOST_SUFFIXES = ['.localhost', '.local', '.internal', '.arpa', '.localdomain'];

function looksLikeBareIpLiteral(host: string): boolean {
  const clean = host.trim().toLowerCase();
  if (!clean) return true;
  if (clean.startsWith('[') || clean.includes(':')) return true; // IPv6 or IPv4-mapped IPv6
  if (/^\d+\.\d+\.\d+\.\d+$/u.test(clean)) return true; // standard dotted IPv4
  const parts = clean.split('.');
  // Reject integer / hex / octal obfuscated IPv4 hostnames (e.g. 2130706433, 0177.0.0.1, 0x7f.1)
  if (parts.every((part) => /^(?:0x[0-9a-f]+|0[0-7]*|\d+)$/iu.test(part))) return true;
  return false;
}

/**
 * Strictly allow public domain HTTPS URLs only; rejects `http:`, credentials,
 * non-443 ports, `localhost`/internal suffixes, and ALL bare IP literals (SSRF defense).
 */
export function validatePublicHttpsUrl(raw: string): { ok: true; url: URL } | { ok: false; error: string } {
  const trimmed = raw.trim();
  if (!trimmed) return { ok: false, error: '请输入公开的 HTTPS 词表链接。' };
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return { ok: false, error: '链接格式无效，请输入完整的 https:// 网址。' };
  }
  if (parsed.protocol !== 'https:') {
    return { ok: false, error: '安全限制：仅允许 https:// 公开链接，禁止 http:// 或本地协议。' };
  }
  if (parsed.username || parsed.password) {
    return { ok: false, error: '链接不可包含用户名或密码凭据。' };
  }
  if (parsed.port && parsed.port !== '443') {
    return { ok: false, error: '安全限制：仅允许标准 HTTPS 443 端口。' };
  }
  const host = parsed.hostname.toLowerCase().replace(/\.$/u, '');
  if (!host || host === 'localhost' || !host.includes('.') || FORBIDDEN_HOST_SUFFIXES.some((suf) => host.endsWith(suf))) {
    return { ok: false, error: '安全限制：禁止访问 localhost 或内网域名。' };
  }
  if (looksLikeBareIpLiteral(host)) {
    return { ok: false, error: '安全限制：禁止直接访问 IP 地址（含 IPv4 / IPv6 / 映射地址）。' };
  }
  return { ok: true, url: parsed };
}

/**
 * Pure client-side anonymous CORS fetch for BYO public URLs.
 * Re-validates the final resolved `response.url` against `validatePublicHttpsUrl` before
 * reading the response body to neutralize 302 redirects onto loopback/private targets.
 */
function decodeUrlFileName(rawName: string): string {
  try {
    return decodeURIComponent(rawName);
  } catch {
    return rawName;
  }
}

export async function fetchPublicHistoricalUrl(rawUrl: string): Promise<{ fileName: string; bytes: Uint8Array }> {
  const check = validatePublicHttpsUrl(rawUrl);
  if (!check.ok) throw new Error(check.error);

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 15_000);
  try {
    let response: Response;
    try {
      response = await fetch(check.url.href, {
        method: 'GET',
        mode: 'cors',
        credentials: 'omit',
        referrerPolicy: 'no-referrer',
        redirect: 'follow',
        signal: controller.signal,
      });
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') {
        throw new Error('拉取超时（超过 15 秒），请检查网络或下载到本地后拖入导入。');
      }
      throw new Error('目标站点未开启浏览器跨域 CORS 放行或连接失败，请直接用浏览器下载文件后拖入本弹窗本地导入。');
    }

    const finalUrlCheck = validatePublicHttpsUrl(response.url || check.url.href);
    if (!finalUrlCheck.ok) {
      controller.abort();
      throw new Error(`重定向后的目标地址未通过安全校验：${finalUrlCheck.error}`);
    }
    if (!response.ok) {
      throw new Error(`远程服务器返回 HTTP ${response.status}，请确认公开链接有效。`);
    }

    const contentLengthHeader = response.headers.get('content-length');
    if (contentLengthHeader) {
      const expected = Number.parseInt(contentLengthHeader, 10);
      if (Number.isFinite(expected) && expected > MAX_REMOTE_FETCH_BYTES) {
        controller.abort();
        throw new Error('目标文件超过 15 MiB 体积上限，请先本地下载并精简词表后导入。');
      }
    }

    const chunks: Uint8Array[] = [];
    let total = 0;
    const reader = response.body?.getReader();
    if (!reader) {
      const buf = new Uint8Array(await response.arrayBuffer());
      if (buf.byteLength > MAX_REMOTE_FETCH_BYTES) {
        throw new Error('目标文件超过 15 MiB 体积上限。');
      }
      const nameFromUrl = finalUrlCheck.url.pathname.split('/').filter(Boolean).pop() || 'remote-table.tsv';
      return { fileName: decodeUrlFileName(nameFromUrl), bytes: buf };
    }

    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!value) continue;
      total += value.byteLength;
      if (total > MAX_REMOTE_FETCH_BYTES) {
        await reader.cancel().catch(() => undefined);
        controller.abort();
        throw new Error('目标文件流超过 15 MiB 体积上限，已中止下载。');
      }
      chunks.push(value);
    }

    const merged = new Uint8Array(total);
    let offset = 0;
    for (const chunk of chunks) {
      merged.set(chunk, offset);
      offset += chunk.byteLength;
    }
    const nameFromUrl = finalUrlCheck.url.pathname.split('/').filter(Boolean).pop() || 'remote-table.tsv';
    return { fileName: decodeUrlFileName(nameFromUrl), bytes: merged };
  } finally {
    clearTimeout(timer);
  }
}

function safeUnzipFiles(
  bytes: Uint8Array,
  allowFile: (lowerPath: string) => boolean,
): Record<string, Uint8Array> {
  let cumulativeBytes = 0;
  let rejectedReason = '';

  const filter: UnzipFileFilter = (file) => {
    const lower = file.name.replace(/\\/gu, '/').toLowerCase();
    if (lower.includes('..') || lower.startsWith('/')) return false;
    if (!allowFile(lower)) return false;
    const size = file.originalSize ?? 0;
    if (size > MAX_ZIP_SINGLE_FILE_BYTES) {
      rejectedReason = `压缩包内单文件（${file.name}）超过 25 MiB 上限，已拦截以防内存溢出。`;
      return false;
    }
    cumulativeBytes += size;
    if (cumulativeBytes > MAX_ZIP_TOTAL_BYTES) {
      rejectedReason = '压缩包解压总大小超过 50 MiB 安全上限，已拦截。';
      return false;
    }
    return true;
  };

  let extracted: Record<string, Uint8Array>;
  try {
    extracted = unzipSync(bytes, { filter });
  } catch {
    throw new Error('无法解压压缩包（.xlsx / .zip），请确认文件未损坏且未加密。');
  }
  if (rejectedReason) {
    throw new Error(rejectedReason);
  }
  let actualTotalBytes = 0;
  for (const [entryName, entryData] of Object.entries(extracted)) {
    if (entryData.byteLength > MAX_ZIP_SINGLE_FILE_BYTES) {
      throw new Error(`压缩包内单文件（${entryName}）实际解压超过 25 MiB 上限，已拦截以防内存溢出。`);
    }
    actualTotalBytes += entryData.byteLength;
    if (actualTotalBytes > MAX_ZIP_TOTAL_BYTES) {
      throw new Error('压缩包实际解压总大小超过 50 MiB 安全上限，已拦截。');
    }
  }
  return extracted;
}

function decodeXmlEntities(raw: string): string {
  return raw.replace(/&(amp|lt|gt|quot|apos|#\d+|#x[0-9a-fA-F]+);/gu, (full, entity: string) => {
    switch (entity) {
      case 'amp': return '&';
      case 'lt': return '<';
      case 'gt': return '>';
      case 'quot': return '"';
      case 'apos': return "'";
      default: {
        if (entity.startsWith('#x') || entity.startsWith('#X')) {
          const code = Number.parseInt(entity.slice(2), 16);
          return Number.isInteger(code) && code > 0 && code <= 0x10FFFF && !(code >= 0xD800 && code <= 0xDFFF)
            ? String.fromCodePoint(code)
            : full;
        }
        if (entity.startsWith('#')) {
          const code = Number.parseInt(entity.slice(1), 10);
          return Number.isInteger(code) && code > 0 && code <= 0x10FFFF && !(code >= 0xD800 && code <= 0xDFFF)
            ? String.fromCodePoint(code)
            : full;
        }
        return full;
      }
    }
  });
}

function extractInlineText(xmlFragment: string): string {
  const withoutPhonetic = xmlFragment.replace(/<rPh\b[^>]*>[\s\S]*?<\/rPh>/giu, '');
  let out = '';
  const tRe = /<t\b[^>]*>([\s\S]*?)<\/t>/giu;
  for (let m = tRe.exec(withoutPhonetic); m; m = tRe.exec(withoutPhonetic)) {
    out += decodeXmlEntities(m[1]);
  }
  return out;
}

function excelColLettersToIndex(ref: string): number {
  const letters = ref.match(/^([A-Za-z]+)/u)?.[1]?.toUpperCase();
  if (!letters) return -1;
  let col = 0;
  for (let i = 0; i < letters.length; i++) {
    col = col * 26 + (letters.charCodeAt(i) - 64);
  }
  return col - 1;
}

function parseXmlAttributes(attrText: string): Record<string, string> {
  const attrs: Record<string, string> = {};
  const attrRe = /([A-Za-z_:][\w:.-]*)\s*=\s*(?:"([^"]*)"|'([^']*)')/gu;
  for (let m = attrRe.exec(attrText); m; m = attrRe.exec(attrText)) {
    attrs[m[1]] = decodeXmlEntities(m[2] ?? m[3] ?? '');
  }
  return attrs;
}

function findZipEntryText(files: Record<string, Uint8Array>, exactOrSuffix: string): string | null {
  const target = exactOrSuffix.toLowerCase();
  for (const [key, data] of Object.entries(files)) {
    if (key.toLowerCase() === target) {
      return new TextDecoder('utf-8').decode(data);
    }
  }
  return null;
}

function resolveFirstWorksheetXml(files: Record<string, Uint8Array>): string | null {
  const direct = findZipEntryText(files, 'xl/worksheets/sheet1.xml');
  if (direct) return direct;
  const candidates = Object.keys(files)
    .filter((k) => /^xl\/worksheets\/[^/]+\.xml$/iu.test(k))
    .sort((a, b) => a.localeCompare(b));
  if (!candidates.length) return null;
  return new TextDecoder('utf-8').decode(files[candidates[0]]);
}

function parseSharedStrings(xml: string | null): string[] {
  if (!xml) return [];
  const strings: string[] = [];
  const siRe = /<si\b[^>]*>([\s\S]*?)<\/si>/giu;
  for (let m = siRe.exec(xml); m; m = siRe.exec(xml)) {
    strings.push(extractInlineText(m[1]));
  }
  return strings;
}

/**
 * Pure client-side `.xlsx` reader built on `fflate.unzipSync` with strict entry allowlist and ZIP-bomb caps.
 */
export function readXlsxRows(bytes: Uint8Array): string[][] {
  const files = safeUnzipFiles(
    bytes,
    (lower) => lower === 'xl/sharedstrings.xml' || /^xl\/worksheets\/[^/]+\.xml$/u.test(lower),
  );
  const sheetXml = resolveFirstWorksheetXml(files);
  if (!sheetXml) {
    throw new Error('未在 .xlsx 中找到有效工作表（xl/worksheets/sheet1.xml）。');
  }
  const sharedStrings = parseSharedStrings(findZipEntryText(files, 'xl/sharedStrings.xml'));
  const rows: string[][] = [];
  const rowRe = /<row\b[^>]*>([\s\S]*?)<\/row>/giu;

  for (let rm = rowRe.exec(sheetXml); rm; rm = rowRe.exec(sheetXml)) {
    const rowContent = rm[1];
    const rowCells: string[] = [];
    let fallbackCol = 0;
    const cellRe = /<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/giu;

    for (let cm = cellRe.exec(rowContent); cm; cm = cellRe.exec(rowContent)) {
      const attrs = parseXmlAttributes(cm[1] ?? '');
      const colIdx = attrs.r ? excelColLettersToIndex(attrs.r) : fallbackCol;
      if (colIdx < 0) continue;
      fallbackCol = colIdx + 1;
      const body = cm[2] ?? '';
      const cellType = (attrs.t ?? '').toLowerCase();
      let value = '';

      if (cellType === 'inlinestr') {
        const isMatch = /<is\b[^>]*>([\s\S]*?)<\/is>/iu.exec(body);
        value = extractInlineText(isMatch?.[1] ?? body);
      } else {
        const vMatch = /<v\b[^>]*>([\s\S]*?)<\/v>/iu.exec(body);
        const rawV = vMatch ? decodeXmlEntities(vMatch[1]) : '';
        if (cellType === 's') {
          const idx = Number.parseInt(rawV, 10);
          value = Number.isInteger(idx) && idx >= 0 && idx < sharedStrings.length ? sharedStrings[idx] : '';
        } else if (cellType === 'b') {
          value = rawV === '1' ? 'TRUE' : 'FALSE';
        } else {
          value = rawV;
        }
      }
      while (rowCells.length <= colIdx) rowCells.push('');
      rowCells[colIdx] = value.trim();
    }

    if (rowCells.some((c) => c.length > 0)) {
      rows.push(rowCells);
    }
  }
  return rows;
}

export interface RimeYamlParseResult {
  rows: string[][];
  detectedLicense?: string;
}

/**
 * Lexical parser for Rime `.dict.yaml` / `.yaml` files. Never executes YAML tags;
 * blocks prototype-pollution keys and collects `#` header license notes.
 */
export function parseRimeDictYaml(raw: string): RimeYamlParseResult {
  const lines = raw.replace(/^\uFEFF/u, '').split(/\r?\n/u);
  if (lines.length > MAX_RIME_LINES) {
    throw new Error(`Rime 码表超过 ${MAX_RIME_LINES} 行上限，请拆分后导入。`);
  }
  const commentNotes: string[] = [];
  let inHeader = false;
  let passedHeaderEnd = !lines.some((l) => l.trim() === '---' || l.trim() === '...');
  const dataRows: string[][] = [];

  for (const line of lines) {
    const trimmed = line.trim();
    if (!passedHeaderEnd) {
      if (trimmed.startsWith('#')) {
        const noteText = trimmed.replace(/^#+\s*/u, '').trim();
        if (/licen[cs]e|copyright|cc[-\s]?by|cc0|mit|gpl|apache|版权|许可|授權/iu.test(noteText)) {
          commentNotes.push(noteText);
        }
        continue;
      }
      if (trimmed === '---') {
        inHeader = true;
        continue;
      }
      if (trimmed === '...') {
        passedHeaderEnd = true;
        inHeader = false;
        continue;
      }
      if (inHeader) continue;
    }

    if (!trimmed || trimmed.startsWith('#')) continue;
    const cols = line.split('\t').map((c) => c.trim());
    if (cols.length < 2 || !cols[0] || !cols[1]) continue;
    if (cols[0] === '__proto__' || cols[0] === 'constructor' || cols[0] === 'prototype') continue;
    dataRows.push([cols[0], cols[1], cols[2] ?? '']);
  }

  if (!dataRows.length) {
    throw new Error('未能从 .dict.yaml 中解析出“字词[Tab]拟音”条目。');
  }
  return {
    rows: [['zi', 'OC', 'weight'], ...dataRows],
    detectedLicense: commentNotes.length ? commentNotes.slice(0, 2).join('；') : undefined,
  };
}

export interface CldfZipParseResult {
  rows: string[][];
  languages: string[];
  defaultLanguageId: string;
  detectedLicense?: string;
}

function findZipEntryKey(files: Record<string, Uint8Array>, predicate: (lowerPath: string) => boolean): string | null {
  const matches = Object.keys(files).filter((k) => predicate(k.replace(/\\/gu, '/').toLowerCase()));
  if (!matches.length) return null;
  matches.sort((a, b) => a.split('/').length - b.split('/').length || a.localeCompare(b));
  return matches[0];
}

/**
 * Pure client-side CLDF `.zip` parser built on allowlisted `fflate.unzipSync`.
 * Reads `cldf-metadata.json` / `LICENSE*`, resolves `parameters.csv` gloss/Han characters,
 * and allows multi-language `Language_ID` filtering in the UI.
 */
export function parseCldfZipBytes(bytes: Uint8Array): CldfZipParseResult {
  const files = safeUnzipFiles(bytes, (lower) => {
    const base = lower.split('/').pop() ?? '';
    return /\.(?:csv|tsv|json|txt|md)$/u.test(lower) || /^(?:license|copying)/u.test(base);
  });

  const licenseParts: string[] = [];
  const metaKey = findZipEntryKey(files, (l) => l.endsWith('cldf-metadata.json') || l.endsWith('metadata.json'));
  if (metaKey) {
    try {
      const meta = JSON.parse(new TextDecoder('utf-8').decode(files[metaKey])) as Record<string, unknown>;
      if (typeof meta['dc:title'] === 'string') licenseParts.push(meta['dc:title']);
      if (typeof meta['dc:license'] === 'string') licenseParts.push(`许可：${meta['dc:license']}`);
      if (typeof meta['dc:bibliographicCitation'] === 'string') licenseParts.push(meta['dc:bibliographicCitation']);
    } catch {
      // Ignore malformed metadata JSON
    }
  }
  const licKey = findZipEntryKey(files, (l) => /^(?:[^/]+\/)*(?:license|copying)(?:\.[^/]+)?$/iu.test(l));
  if (!licenseParts.length && licKey) {
    const firstLines = new TextDecoder('utf-8').decode(files[licKey]).split(/\r?\n/u).slice(0, 3).join(' ').trim();
    if (firstLines) licenseParts.push(firstLines.slice(0, 160));
  }

  const formsKey =
    findZipEntryKey(files, (l) => l.endsWith('/forms.csv') || l === 'forms.csv') ??
    findZipEntryKey(files, (l) => /\.(?:csv|tsv)$/u.test(l) && !/parameters|languages|cognates|borrowings/iu.test(l));
  if (!formsKey) {
    throw new Error('CLDF 压缩包内未找到 forms.csv 或有效词表文件。');
  }

  const rawForms = new TextDecoder('utf-8').decode(files[formsKey]);
  const formRows = readDialectTable(rawForms);
  if (formRows.length < 2) {
    throw new Error('CLDF forms.csv 中没有可导入的数据行。');
  }
  const fHead = formRows[0].map((h) => h.trim().toLowerCase());
  const paramIdCol = fHead.findIndex((h) => h === 'parameter_id' || h === 'concept_id');
  const langIdCol = fHead.findIndex((h) => h === 'language_id' || h === 'doculect');
  const formCol = fHead.findIndex((h) => h === 'form');
  const valueCol = fHead.findIndex((h) => h === 'value');
  const wordDirectCol = fHead.findIndex((h) => BS_WORD_HEADERS.has(h) || h === 'character' || h === 'chinese_character');
  const ocCol = formCol >= 0 ? formCol : valueCol;
  if (ocCol < 0) {
    throw new Error('CLDF 词表缺少 Form 或 Value 拟音列。');
  }

  // Optional parameters.csv lookup (`Parameter_ID -> Hanzi / Concept`)
  const paramMap = new Map<string, { word: string; gloss: string }>();
  const paramsKey = findZipEntryKey(files, (l) => l.endsWith('/parameters.csv') || l === 'parameters.csv');
  if (paramsKey) {
    const paramRows = readDialectTable(new TextDecoder('utf-8').decode(files[paramsKey]));
    if (paramRows.length >= 2) {
      const pHead = paramRows[0].map((h) => h.trim().toLowerCase());
      const pIdCol = pHead.findIndex((h) => h === 'id' || h === 'parameter_id');
      const pCharCol = pHead.findIndex((h) => ['chinese_character', 'character', 'hanzi', 'zi', 'char', 'graph'].includes(h));
      const pNameCol = pHead.findIndex((h) => h === 'name' || h === 'concept' || h === 'gloss' || h === 'description');
      for (const r of paramRows.slice(1)) {
        const pid = pIdCol >= 0 ? (r[pIdCol] ?? '').trim() : '';
        if (!pid) continue;
        const chVal = pCharCol >= 0 ? (r[pCharCol] ?? '').trim() : '';
        const nameVal = pNameCol >= 0 ? (r[pNameCol] ?? '').trim() : '';
        const hanFromName = chVal || (nameVal.match(/\p{Script=Han}/u)?.[0] ?? nameVal);
        paramMap.set(pid, { word: hanFromName, gloss: nameVal });
      }
    }
  }

  const outRows: string[][] = [['zi', 'OC', 'gloss', 'Language_ID']];
  const langCounts = new Map<string, number>();

  for (const r of formRows.slice(1)) {
    const ocVal = (r[ocCol] ?? '').trim();
    if (!ocVal) continue;
    const pid = paramIdCol >= 0 ? (r[paramIdCol] ?? '').trim() : '';
    const langId = langIdCol >= 0 ? (r[langIdCol] ?? '').trim() : '';
    const directWord = wordDirectCol >= 0 ? (r[wordDirectCol] ?? '').trim() : '';
    const paramInfo = pid ? paramMap.get(pid) : undefined;
    const word = directWord || paramInfo?.word || pid;
    if (!word) continue;
    if (langId) langCounts.set(langId, (langCounts.get(langId) ?? 0) + 1);
    outRows.push([word, ocVal, paramInfo?.gloss ?? '', langId]);
  }

  const languages = [...langCounts.keys()];
  const ocPreferred = languages.find((id) => /old[_\-\s]?chinese|^oc$|^och$/iu.test(id)) ?? '';
  return {
    rows: outRows,
    languages,
    defaultLanguageId: ocPreferred || (languages.length === 1 ? languages[0] : ''),
    detectedLicense: licenseParts.length ? licenseParts.join(' · ') : undefined,
  };
}

/**
 * Parse clipboard / loose pasted historical Chinese text.
 * Supports Rime `.dict.yaml`, CSV/TSV tables, and loose paper snippets like `關 *kˤro[n] 雎(*tsʰa)`.
 */
export function parsePastedHistoricalText(raw: string): { rows: string[][]; detectedLicense?: string; isHistorical: boolean } {
  const clean = raw.replace(/^\uFEFF/u, '').trim();
  if (!clean) throw new Error('请先粘贴需要解析的词表内容。');

  // 1. Detect Rime YAML snippet
  if (/^\s*---[\s\S]*\n\.\.\./mu.test(clean) || /^#\s*Rime/im.test(clean)) {
    const parsed = parseRimeDictYaml(clean);
    return { rows: parsed.rows, detectedLicense: parsed.detectedLicense, isHistorical: true };
  }

  // 2. Try standard delimited table (TSV/CSV)
  const tableRows = readDialectTable(clean);
  if ((tableRows[0]?.length ?? 0) >= 2 && tableRows.every((r) => r.length >= 2)) {
    return { rows: tableRows, isHistorical: isBaxterSagartTableHeader(tableRows[0]) || /[*＊ˤʷɢŋƛǟ]/u.test(clean) };
  }

  // 3. Extract loose `漢字 + *拟音 / [拟音] / (拟音)` snippets from paper text or web tables
  const pairs: string[][] = [];
  const lines = clean.split(/\r?\n/u);
  const pairRe = /(\p{Script=Han})\s*(?:[:：]\s*)?(?:[*＊]([^\s()（）,;；。]+)|[（(]\s*([*＊][^\s()（）]+)\s*[)）]|\[([^\]\s]+)\]|\/([^/\s]+)\/)/gu;
  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    let matchedInLine = false;
    for (let m = pairRe.exec(trimmed); m; m = pairRe.exec(trimmed)) {
      const ch = m[1];
      const rec = (m[2] || m[3] || m[4] || m[5] || '').trim();
      if (ch && rec) {
        pairs.push([ch, rec.startsWith('*') ? rec : `*${rec}`]);
        matchedInLine = true;
      }
    }
    if (!matchedInLine) {
      // Handle whitespace-separated two-token lines like `關 kˤron`
      const parts = trimmed.split(/\s+/u).filter(Boolean);
      if (parts.length >= 2 && /^\p{Script=Han}+$/u.test(parts[0]) && /^[A-Za-z*?ʕˁɡŋʔɢƛλǟčšž]/u.test(parts[1])) {
        pairs.push([parts[0], parts[1], parts.slice(2).join(' ')]);
      }
    }
  }
  if (!pairs.length) {
    throw new Error('未识别出两列制表符/逗号表格或“汉字 *拟音”词条片段，请检查粘贴格式。');
  }
  return {
    rows: [['zi', 'OC', 'gloss'], ...pairs],
    isHistorical: true,
  };
}

function applyCustomPatches(raw: string, customSymbolMap?: Readonly<Record<string, string>>): string {
  if (!customSymbolMap) return raw;
  const entries = Object.entries(customSymbolMap)
    .filter(([k, v]) => k.length > 0 && v.length > 0)
    .sort((a, b) => b[0].length - a[0].length);
  let out = raw;
  for (const [src, target] of entries) {
    out = out.split(src).join(target);
  }
  return out;
}

function collectOffendingSymbols(rawToken: string): string[] {
  const probe = rawToken.trim().replace(/[*?()[\]{}<>\s.\-+→←~'"`“”‘’]/gu, '');
  const bad: string[] = [];
  for (const ch of probe) {
    if (/[A-Z]/u.test(ch) || !/^[\p{L}\p{M}\p{Nd} ͜͡ꜛꜜ\-().'˥˦˧˨˩꜒꜓꜔꜕꜖⁰¹²³⁴⁵⁶⁷⁸⁹‿·˞˔˕˖˗˓˒ʶˀˁᵚᶤ]+$/u.test(ch)) {
      bad.push(ch);
    }
  }
  if (!bad.length && probe) return [probe.slice(0, 4)];
  return [...new Set(bad)];
}

/**
 * Convert a single Baxter–Sagart (2014) Old Chinese token to VoxFigura-safe IPA.
 */
export function convertBaxterSagartOcToIpa(
  raw: string,
  customSymbolMap?: Readonly<Record<string, string>>,
): string | null {
  let s = raw.trim().replace(/^["'`“”‘’]+|["'`“”‘’]+$/gu, '');
  if (!s) return null;

  s = s.replace(/[*?()[\]{}<>\s]/gu, '');
  if (!s) return null;

  // Strip unspecified schwa/consonant preinitial markers `Cə.` / `C.`
  s = s.replace(/^(?:Cə[.\-]?)+/gu, '').replace(/Cə[.\-]?/gu, '').replace(/C\./gu, '');

  // Assimilate homorganic nasal preinitial `N-` / `N.` before stripping hyphens/dots
  s = s.replace(/N[.\-]([^\s.\-])/gu, (_match, next: string) => {
    if (/^[pbm]/u.test(next)) return `m${next}`;
    if (/^[qGɢʁ]/u.test(next)) return `ɴ${next}`;
    if (/^[kgɡŋx]/u.test(next)) return `ŋ${next}`;
    return `n${next}`;
  });

  s = s.replace(/[.\-+→←~']/gu, '');
  if (!s) return null;

  s = applyCustomPatches(s, customSymbolMap);
  s = s.replace(/ˁ/gu, 'ˤ').replace(/@/gu, 'ə').replace(/[ᴀA]/gu, 'a');
  s = s.replace(/G/gu, 'ɢ');
  s = s.replace(/ng/gu, 'ŋ');
  s = s.replace(/g/gu, 'ɡ');
  s = s.replace(/(ts|[ptkq])h/gu, '$1ʰ');
  s = s.replace(/([kqɡɢŋxʔ](?:ʰ|ˤ)*)w(?=[aeəiou])/gu, '$1ʷ');
  s = s.replace(/([ptk])̚?$/u, '$1̚');
  s = s.replace(/ʔ̚$/u, 'ʔ');

  if (!s || /[A-Z]/u.test(s) || !/[aeəiou]/u.test(s) || !isDictionaryIpa(s)) {
    return null;
  }
  return s;
}

export interface ZhengzhangConvertContext {
  tableHasGlottalStop?: boolean;
  tableHasCodaQ?: boolean;
  customSymbolMap?: Readonly<Record<string, string>>;
}

/**
 * Convert Zhengzhang Shangfang ASCII-oriented notation to VoxFigura-safe IPA.
 * Applies all 5 Senior Phonologist safeguards:
 *  - Initial `q -> ʔ` ONLY when corpus has `-q` coda and contains no explicit `ʔ`.
 *  - Onset-only voiceless sonorants (`hm/hn/hng/hl/hr/hw`, `mh/nh/ngh/lh/rh/wh`) so coda `ŋh` is untouched.
 *  - `ng -> ŋ` before `g -> ɡ`, labialization `([kɡŋqɢʔx]ʰ?)w`, long vowels `aa/ee/oo/ii/uu/ɯɯ`, trailing bare `[ptk]$`.
 */
export function convertZhengzhangOcToIpa(raw: string, ctx: ZhengzhangConvertContext = {}): string | null {
  let s = raw.trim().replace(/^["'`“”‘’]+|["'`“”‘’]+$/gu, '');
  if (!s) return null;
  s = s.replace(/[*?()[\]{}<>\s]/gu, '').replace(/[.\-+→←~']/gu, '');
  if (!s) return null;

  s = applyCustomPatches(s, ctx.customSymbolMap);
  s = s.replace(/ˁ/gu, 'ˤ').replace(/[ᴀA]/gu, 'a').replace(/@/gu, 'ə');

  const convertInitialQToGlottal = Boolean(ctx.tableHasCodaQ && !ctx.tableHasGlottalStop);
  const vowelMatch = /[aeiouɯə]/u.exec(s);
  if (!vowelMatch) return null;

  let onset = s.slice(0, vowelMatch.index);
  let rhyme = s.slice(vowelMatch.index);

  // Replace onset voiceless sonorants strictly in onset zone (prevents coda `ŋh -> ŋ̥`)
  onset = onset
    .replace(/^(?:hm|mh)/u, 'm̥')
    .replace(/^(?:hng|ngh|hŋ|ŋh)/u, 'ŋ̥')
    .replace(/^(?:hn|nh)/u, 'n̥')
    .replace(/^(?:hl|lh)/u, 'l̥')
    .replace(/^(?:hr|rh)/u, 'r̥')
    .replace(/^(?:hw|wh)/u, 'w̥');
  onset = onset.replace(/([kɡŋqɢʔx])wh$/u, '$1ʰʷ').replace(/ng/gu, 'ŋ').replace(/g/gu, 'ɡ').replace(/(ts|[ptkq])h/gu, '$1ʰ');
  if (convertInitialQToGlottal) {
    onset = onset.replace(/^q(?!ʰ)/u, 'ʔ');
  }
  onset = onset.replace(/([kɡŋqɢʔx]ʰ?)w$/u, '$1ʷ');

  // Rhyme processing
  rhyme = rhyme
    .replace(/aa/gu, 'aː')
    .replace(/ee/gu, 'eː')
    .replace(/oo/gu, 'oː')
    .replace(/ii/gu, 'iː')
    .replace(/uu/gu, 'uː')
    .replace(/ɯɯ/gu, 'ɯː')
    .replace(/ng/gu, 'ŋ')
    .replace(/g/gu, 'ɡ')
    .replace(/q$/u, 'ʔ')
    .replace(/([ptk])̚?$/u, '$1̚')
    .replace(/ʔ̚$/u, 'ʔ');

  const out = (onset + rhyme).normalize('NFC');
  if (!out || /[A-Z]/u.test(out) || !/[aeəiouɯ]/u.test(out) || !isDictionaryIpa(out)) {
    return null;
  }
  return out;
}

/**
 * Convert Starostin / Tower of Babel ASCII/Unicode notation to VoxFigura-safe IPA.
 * Applies all 3 Senior Phonologist safeguards:
 *  - Maps `ƛ -> t͡ɬ`, `λ -> d͡ɮ`, `ǟ -> æː`, `ä -> æ`, `č/ǯ/š/ž`, long vowels BEFORE stripping stray accents.
 *  - Preserves word-initial `ʕ` as voiced pharyngeal fricative; post-consonantal `ʕ`/`ˁ` -> `ˤ`.
 */
export function convertStarostinOcToIpa(
  raw: string,
  customSymbolMap?: Readonly<Record<string, string>>,
): string | null {
  let s = raw.trim().replace(/^["'`“”‘’]+|["'`“”‘’]+$/gu, '');
  if (!s) return null;
  s = s.replace(/[*?()[\]{}<>\s]/gu, '').replace(/[.\-+→←~'∅]/gu, '');
  if (!s) return null;

  s = applyCustomPatches(s, customSymbolMap);

  // 1. Precomposed / Starostin-specific lateral & palatal symbols BEFORE accent cleanup
  s = s
    .replace(/ƛh/gu, 't͡ɬʰ')
    .replace(/ƛ/gu, 't͡ɬ')
    .replace(/λ/gu, 'd͡ɮ')
    .replace(/čh/gu, 't͡ʃʰ')
    .replace(/č/gu, 't͡ʃ')
    .replace(/ǯ/gu, 'd͡ʒ')
    .replace(/š/gu, 'ʃ')
    .replace(/ž/gu, 'ʒ')
    .replace(/ǟ/gu, 'æː')
    .replace(/ä/gu, 'æ')
    .replace(/ā/gu, 'aː')
    .replace(/ē/gu, 'eː')
    .replace(/ī/gu, 'iː')
    .replace(/ō/gu, 'oː')
    .replace(/ū/gu, 'uː')
    .replace(/ə̄/gu, 'əː')
    .replace(/ɨ̄/gu, 'ɨː');

  // Strip stray combining acute/grave/circumflex/caron pitch/stress marks and trailing digit accents
  s = s.normalize('NFD').replace(/[\u0300\u0301\u0302\u030C]/gu, '').normalize('NFC');
  s = s.replace(/[0-9]+$/gu, '');

  // Word-initial `ʕ` stays `ʕ`; post-consonantal `ʕ`/`ˁ` becomes `ˤ`
  s = s.replace(/(?<=.)[ʕˁ]/gu, 'ˤ').replace(/^ˁ/u, 'ʕ');

  s = s
    .replace(/ng/gu, 'ŋ')
    .replace(/g/gu, 'ɡ')
    .replace(/(ts|[ptkq])h/gu, '$1ʰ')
    .replace(/([kɡŋqɢʔʕx]ʰ?ˤ?)w(?=[aeəiouɨæ])/gu, '$1ʷ')
    .replace(/([ptk])̚?$/u, '$1̚')
    .replace(/ʔ̚$/u, 'ʔ');

  if (!s || /[A-Z]/u.test(s) || !/[aeəiouɨæ]/u.test(s) || !isDictionaryIpa(s)) {
    return null;
  }
  return s;
}

export function convertRawIpaToken(
  raw: string,
  customSymbolMap?: Readonly<Record<string, string>>,
): string | null {
  let s = raw.trim().replace(/^[*\/[\]()]+|[\]/()]+$/gu, '').replace(/\s+/gu, '');
  if (!s) return null;
  s = applyCustomPatches(s, customSymbolMap).replace(/g/gu, 'ɡ').normalize('NFC');
  return isDictionaryIpa(s) ? s : null;
}

const BS_WORD_HEADERS = new Set([
  'zi', 'zi_utf8', 'hanzi', 'char', 'character', 'graph', 'word', 'chinese_character', '字', '汉字', '单字', '字头', '词头', '词条',
]);
const BS_OC_HEADERS = new Set([
  'oc', 'old_chinese', 'old chinese', 'bs_oc', 'baxter_sagart', 'zz_oc', 'form', 'value', 'reading', '上古', '上古音', '上古拟音', '拟音', '读音', '音标', 'ipa',
]);
const BS_MC_HEADERS = new Set([
  'mc', 'middle_chinese', 'middle chinese', '中古', '中古音',
]);
const BS_GLOSS_HEADERS = new Set([
  'gloss', 'meaning', 'def', 'definition', '释义', '义', '备注', 'note',
]);
const BS_LANG_HEADERS = new Set(['language_id', 'doculect', 'language']);

function normalizeHeaderName(cell: string | undefined): string {
  return (cell ?? '').trim().toLowerCase().replace(/\s+/gu, ' ');
}

export function isBaxterSagartTableHeader(headerRow: readonly string[]): boolean {
  const norm = headerRow.map(normalizeHeaderName);
  const wordCol = norm.findIndex((h) => BS_WORD_HEADERS.has(h));
  const ocCol = norm.findIndex((h) => BS_OC_HEADERS.has(h) && h !== 'ipa' && h !== '音标');
  return wordCol >= 0 && ocCol >= 0 && wordCol !== ocCol;
}

export function detectHistoricalTableColumns(rows: readonly (readonly string[])[]): {
  hasHeader: boolean;
  wordCol: number;
  ocCol: number;
  mcCol: number;
  glossCol: number;
  langCol: number;
} {
  const first = rows[0] ?? [];
  const norm = first.map(normalizeHeaderName);
  const hWord = norm.findIndex((h) => BS_WORD_HEADERS.has(h));
  const hOc = norm.findIndex((h) => BS_OC_HEADERS.has(h));
  const hasHeader = hWord >= 0 && hOc >= 0 && hWord !== hOc;
  if (hasHeader) {
    return {
      hasHeader: true,
      wordCol: hWord,
      ocCol: hOc,
      mcCol: norm.findIndex((h) => BS_MC_HEADERS.has(h)),
      glossCol: norm.findIndex((h) => BS_GLOSS_HEADERS.has(h)),
      langCol: norm.findIndex((h) => BS_LANG_HEADERS.has(h)),
    };
  }
  return {
    hasHeader: false,
    wordCol: 0,
    ocCol: 1,
    mcCol: -1,
    glossCol: (first.length ?? 0) >= 3 ? 2 : -1,
    langCol: -1,
  };
}

export function splitBaxterReadings(rawCell: string): string[] {
  const normalized = rawCell
    // Keep first option of bracketed consonant alternatives like *[t,k]ˤra before comma splitting
    .replace(/\[([^\]/,]+)[/,][^\]]*\]/gu, '[$1]')
    // Remove parenthetical "(or ...)" editorial notes before splitting
    .replace(/\s*\(\s*or\b[^)]*\)/giu, '');
  return normalized
    .split(/[,;/\n]+|\s+or\s+/iu)
    .map((part) => part.trim())
    .filter((part) => part.length > 0);
}

export function detectHistoricalNotationPreset(
  sampleTokens: readonly string[],
): Exclude<HistoricalNotationPreset, 'auto'> {
  const joined = sampleTokens.slice(0, 80).join(' ');
  if (/[ƛλǟäčǯšžāēīōūɨ̄ʕ]/u.test(joined)) return 'starostin';
  if (/ɯ|aa|ee|oo|uu|ɯɯ|(?:^|\s)\*?[a-zʔŋɡʰʷ]+[aeiouɯə]q(?:\s|$)/iu.test(joined)) return 'zhengzhang';
  if (/[ˤɢᴀ]|C\.|N-|\*?[A-Za-z]+-[A-Za-z]/u.test(joined)) return 'baxter-sagart';
  if (sampleTokens.some((tok) => convertRawIpaToken(tok) !== null) && !/[A-Z*]/u.test(joined)) return 'raw-ipa';
  return 'baxter-sagart';
}

export interface ParseHistoricalTableOptions {
  preset?: HistoricalNotationPreset;
  wordCol?: number;
  ocCol?: number;
  mcCol?: number;
  glossCol?: number;
  langCol?: number;
  hasHeader?: boolean;
  selectedLanguageId?: string;
  customSymbolMap?: Readonly<Record<string, string>>;
  expandTradVariants?: boolean;
  tradToVariants?: ReadonlyMap<string, readonly string[]>;
  detectedLicense?: string;
}

export function parseHistoricalTable(
  rows: readonly (readonly string[])[],
  options: ParseHistoricalTableOptions = {},
): HistoricalTableParseResult {
  const detected = detectHistoricalTableColumns(rows);
  const wordCol = options.wordCol ?? detected.wordCol;
  const ocCol = options.ocCol ?? detected.ocCol;
  const mcCol = options.mcCol ?? detected.mcCol;
  const glossCol = options.glossCol ?? detected.glossCol;
  const langCol = options.langCol ?? detected.langCol;
  const hasHeader = options.hasHeader ?? detected.hasHeader;

  if (wordCol < 0 || ocCol < 0 || wordCol === ocCol) {
    throw new Error('未识别到字头列（zi/char）与拟音列（OC/IPA）。');
  }

  const bodyRows = hasHeader ? rows.slice(1) : rows;
  const filteredRows = options.selectedLanguageId && langCol >= 0
    ? bodyRows.filter((r) => (r[langCol] ?? '').trim() === options.selectedLanguageId)
    : bodyRows;

  const sampleTokens: string[] = [];
  let tableHasGlottalStop = false;
  let tableHasCodaQ = false;
  for (const r of filteredRows) {
    const rawCell = (r[ocCol] ?? '').trim();
    if (!rawCell) continue;
    if (sampleTokens.length < 120) sampleTokens.push(rawCell);
    if (rawCell.includes('ʔ')) tableHasGlottalStop = true;
    if (/[aeiouɯə]q(?:$|[^a-zʰ])/iu.test(rawCell)) tableHasCodaQ = true;
  }

  const presetUsed = options.preset && options.preset !== 'auto'
    ? options.preset
    : detectHistoricalNotationPreset(sampleTokens);

  const convertToken = (tok: string): string | null => {
    if (presetUsed === 'baxter-sagart') return convertBaxterSagartOcToIpa(tok, options.customSymbolMap);
    if (presetUsed === 'zhengzhang') {
      return convertZhengzhangOcToIpa(tok, {
        tableHasGlottalStop,
        tableHasCodaQ,
        customSymbolMap: options.customSymbolMap,
      });
    }
    if (presetUsed === 'starostin') return convertStarostinOcToIpa(tok, options.customSymbolMap);
    return convertRawIpaToken(tok, options.customSymbolMap);
  };

  const byChar = new Map<string, {
    word: string;
    rawOcs: string[];
    ipas: string[];
    mc?: string;
    gloss?: string;
  }>();
  const unknownCounts = new Map<string, { count: number; sampleRaw: string }>();

  let rowsScanned = 0;
  let validReadings = 0;
  let skippedRows = 0;

  for (const row of filteredRows) {
    const word = (row[wordCol] ?? '').trim();
    const rawOc = (row[ocCol] ?? '').trim();
    if (!word && !rawOc) continue;
    rowsScanned++;
    if (!word || !rawOc) {
      skippedRows++;
      continue;
    }

    const candidates = splitBaxterReadings(rawOc);
    const converted: string[] = [];
    for (const candidate of candidates) {
      const ipa = convertToken(candidate);
      if (ipa) {
        if (!converted.includes(ipa)) converted.push(ipa);
      } else {
        for (const sym of collectOffendingSymbols(applyCustomPatches(candidate, options.customSymbolMap))) {
          const prev = unknownCounts.get(sym);
          if (prev) prev.count += 1;
          else unknownCounts.set(sym, { count: 1, sampleRaw: candidate });
        }
      }
    }
    if (!converted.length) {
      skippedRows++;
      continue;
    }

    const mc = mcCol >= 0 ? (row[mcCol] ?? '').trim() : '';
    const gloss = glossCol >= 0 ? (row[glossCol] ?? '').trim() : '';
    const existing = byChar.get(word);
    if (!existing) {
      byChar.set(word, {
        word,
        rawOcs: [rawOc],
        ipas: converted,
        mc: mc || undefined,
        gloss: gloss || undefined,
      });
    } else {
      if (!existing.rawOcs.includes(rawOc)) existing.rawOcs.push(rawOc);
      for (const ipa of converted) {
        if (!existing.ipas.includes(ipa)) existing.ipas.push(ipa);
      }
      if (!existing.mc && mc) existing.mc = mc;
      if (!existing.gloss && gloss) existing.gloss = gloss;
    }
    validReadings += converted.length;
  }

  // Optional one-way Traditional -> Simplified/Variant expansion (never overwrites explicit entries)
  const variantBuckets = new Map<string, { sources: Set<string>; ipas: string[]; noteParts: string[] }>();
  if (options.expandTradVariants && options.tradToVariants) {
    for (const item of byChar.values()) {
      const targets = options.tradToVariants.get(item.word);
      if (!targets?.length) continue;
      for (const variant of targets) {
        if (byChar.has(variant)) continue;
        let bucket = variantBuckets.get(variant);
        if (!bucket) {
          bucket = { sources: new Set(), ipas: [], noteParts: [] };
          variantBuckets.set(variant, bucket);
        }
        bucket.sources.add(item.word);
        for (const ipa of item.ipas) {
          if (!bucket.ipas.includes(ipa)) bucket.ipas.push(ipa);
        }
        const detail = [item.mc ? `MC ${item.mc}` : '', item.gloss ?? '', `源: ${item.rawOcs.join('/')}`]
          .filter(Boolean)
          .join(' · ');
        if (detail && !bucket.noteParts.includes(detail) && bucket.noteParts.length < 3) {
          bucket.noteParts.push(detail);
        }
      }
    }
  }

  const entries: UserLexiconEntry[] = [];
  const previewRows: HistoricalParsedPreview[] = [];

  for (const item of byChar.values()) {
    const primaryIpa = item.ipas[0];
    const altIpas = item.ipas.slice(1);
    const noteParts: string[] = [];
    if (altIpas.length) noteParts.push(`多音(${altIpas.length + 1})：${item.ipas.join(' / ')}`);
    if (item.mc) noteParts.push(`MC ${item.mc}`);
    if (item.gloss) noteParts.push(item.gloss);
    noteParts.push(`原式: ${item.rawOcs.join(' / ')}`);
    const note = noteParts.join(' · ');

    const entry = personalEntryForReading(item.word, 'ltc', primaryIpa, {}, undefined, note, altIpas);
    if (!entry) continue;
    entries.push(entry);
    if (previewRows.length < 10) {
      previewRows.push({
        word: item.word,
        rawOc: item.rawOcs.join(' / '),
        ipa: primaryIpa,
        altCount: item.ipas.length,
        note,
      });
    }
  }

  let expandedVariantChars = 0;
  for (const [variant, bucket] of variantBuckets.entries()) {
    if (!bucket.ipas.length) continue;
    const primaryIpa = bucket.ipas[0];
    const altIpas = bucket.ipas.slice(1);
    const srcLabel = [...bucket.sources].join('/');
    const note = [
      `由繁「${srcLabel}」自动扩展`,
      altIpas.length ? `多音(${bucket.ipas.length})：${bucket.ipas.join(' / ')}` : '',
      ...bucket.noteParts,
    ]
      .filter(Boolean)
      .join(' · ');
    const entry = personalEntryForReading(variant, 'ltc', primaryIpa, {}, undefined, note, altIpas);
    if (!entry) continue;
    entries.push(entry);
    expandedVariantChars++;
  }

  const unknownSymbols: UnknownSymbolStat[] = [...unknownCounts.entries()]
    .map(([symbol, info]) => ({ symbol, count: info.count, sampleRaw: info.sampleRaw }))
    .sort((a, b) => b.count - a.count)
    .slice(0, 24);

  const externalNotice = options.detectedLicense
    ? `检测到上游许可/来源声明：${options.detectedLicense}\n${HISTORICAL_BYOD_NOTICE}`
    : HISTORICAL_BYOD_NOTICE;

  return {
    presetUsed,
    wordCol,
    ocCol,
    mcCol,
    glossCol,
    langCol,
    rowsScanned,
    validReadings,
    skippedRows,
    expandedVariantChars,
    entries,
    previewRows,
    unknownSymbols,
    externalNotice,
  };
}

export function parseBaxterSagartTable(rows: readonly (readonly string[])[]): HistoricalTableParseResult {
  const result = parseHistoricalTable(rows, { preset: 'baxter-sagart' });
  if (!result.entries.length) {
    throw new Error('未能从表格中解析出有效的上古拟音词条，请检查 zi 与 OC 列内容。');
  }
  return result;
}

export function loadSavedSymbolPatches(): Record<string, string> {
  if (typeof localStorage === 'undefined') return {};
  try {
    const raw = localStorage.getItem(SYMBOL_PATCH_STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
    const clean: Record<string, string> = {};
    for (const [k, v] of Object.entries(parsed as Record<string, unknown>)) {
      if (k === '__proto__' || k === 'constructor' || k === 'prototype') continue;
      if (typeof v === 'string' && k.length > 0 && v.length > 0) clean[k] = v;
    }
    return clean;
  } catch {
    return {};
  }
}

export function saveSymbolPatches(patches: Readonly<Record<string, string>>): void {
  if (typeof localStorage === 'undefined') return;
  try {
    const clean: Record<string, string> = {};
    for (const [k, v] of Object.entries(patches)) {
      if (k && v && k !== '__proto__' && k !== 'constructor' && k !== 'prototype') {
        clean[k] = v;
      }
    }
    localStorage.setItem(SYMBOL_PATCH_STORAGE_KEY, JSON.stringify(clean));
  } catch {
    // Ignore storage quota errors
  }
}
