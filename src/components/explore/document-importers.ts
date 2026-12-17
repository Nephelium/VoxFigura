import { unzipSync, type UnzipFileFilter } from 'fflate';
import { t } from '@/i18n';
import {
  asPlainText,
  isDirectMarkIpa,
  sanitizeExploreHtml,
  stripBracketsAndNormalizeIpa,
  type ExploreDocument,
  type ExploreTableSheet,
} from './explore-content';

const MAX_ZIP_ENTRY_BYTES = 25 * 1024 * 1024;
const MAX_ZIP_TOTAL_BYTES = 30 * 1024 * 1024;
const MAX_ZIP_ENTRIES = 2000;
const MAX_XLSX_SHEETS = 20;
const MAX_SHEET_ROWS = 5000;
const MAX_SHEET_COLS = 64;
const MAX_TOTAL_CELL_CHARS = 500_000;
const MAX_FILE_BYTES = 50 * 1024 * 1024;

const OLE2_MAGIC = [0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1];
const IPA_HEADER_RE = /ipa|音标|音標|读音|拟音|擬音|严式|厳密|宽式|広義|pronunciation|phonetic|transcription|方言|发音|発音|声母|韵母|切韵|上古|中古/iu;
const NON_IPA_HEADER_RE = /^(?:词目|词条|例词|字头|汉字|词形|释义|词义|义项|备注|注释|说明|语种|语言|时代|出处|来源|编号|序号|見出し語|言語|時代|備考|注釈|id|no\.?|word|lemma|orthography|spelling|gloss|meaning|note|notes|comment|comments|language|source|ref)$/iu;
const DISTINCTIVE_IPA_RE = /[ɑɐɒæɓʙβɔɕçɗɖðəɘɚɛɜɝɞɟʄɡɠɢʛɦɧħɥʜɨɪʝɭɬɫɮʟɱɯɰŋɳɲɴøɵɸθœɶʘɹɺɾɻʀʁɽʂʃʈʧʉʊʋⱱʌɣɤʍχʎʏʑʐʒʔʡʕʢǀǁǂǃʰʱʲʷˠˤˡⁿ̚ːˑˈˌ˥˦˧˨˩]/u;

export function isOle2Binary(bytes: Uint8Array): boolean {
  if (bytes.byteLength < OLE2_MAGIC.length) return false;
  return OLE2_MAGIC.every((b, idx) => bytes[idx] === b);
}

export function assertSafeXmlContent(xml: string, label = 'XML'): void {
  if (/<!(?:DOCTYPE|ENTITY)\b/iu.test(xml)) {
    throw new Error(t('explore.importer.xmlUnsafe', { label }));
  }
}

export function safeUnzipExplore(
  bytes: Uint8Array,
  allowFile: (lowerPath: string) => boolean,
): Record<string, Uint8Array> {
  let cumulativeBytes = 0;
  let entryCount = 0;
  let rejectedReason = '';

  const filter: UnzipFileFilter = (file) => {
    const lower = file.name.replace(/\\/gu, '/').toLowerCase();
    if (lower.includes('..') || lower.startsWith('/')) return false;
    entryCount++;
    if (entryCount > MAX_ZIP_ENTRIES) {
      rejectedReason = t('explore.importer.zipTooManyEntries', { max: MAX_ZIP_ENTRIES });
      return false;
    }
    if (!allowFile(lower)) return false;
    const size = file.originalSize ?? 0;
    if (size > MAX_ZIP_ENTRY_BYTES) {
      rejectedReason = t('explore.importer.zipEntryTooLarge', { name: file.name });
      return false;
    }
    cumulativeBytes += size;
    if (cumulativeBytes > MAX_ZIP_TOTAL_BYTES) {
      rejectedReason = t('explore.importer.zipTotalTooLarge');
      return false;
    }
    return true;
  };

  let files: Record<string, Uint8Array>;
  try {
    files = unzipSync(bytes, { filter });
  } catch {
    throw new Error(t('explore.importer.zipParseFailed'));
  }
  if (rejectedReason) throw new Error(rejectedReason);

  for (const data of Object.values(files)) {
    if (data.byteLength > MAX_ZIP_ENTRY_BYTES) {
      throw new Error(t('explore.importer.zipUnpackedEntryTooLarge'));
    }
  }
  return files;
}

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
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

function parseXmlAttributes(attrText: string): Record<string, string> {
  const attrs: Record<string, string> = {};
  const attrRe = /([A-Za-z_:][\w:.-]*)\s*=\s*(?:"([^"]*)"|'([^']*)')/gu;
  for (let m = attrRe.exec(attrText); m; m = attrRe.exec(attrText)) {
    attrs[m[1]] = decodeXmlEntities(m[2] ?? m[3] ?? '');
  }
  return attrs;
}

function findZipText(files: Record<string, Uint8Array>, exactLowerPath: string): string | null {
  for (const [k, v] of Object.entries(files)) {
    if (k.replace(/\\/gu, '/').toLowerCase() === exactLowerPath) {
      return new TextDecoder('utf-8').decode(v);
    }
  }
  return null;
}

function extractInlineXmlText(xmlFragment: string): string {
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

/**
 * Heuristically identify spreadsheet columns that contain bare unbracketed IPA transcriptions.
 */
export function detectIpaColumns(headers: readonly string[], rows: readonly (readonly string[])[]): number[] {
  const colCount = Math.max(headers.length, ...rows.slice(0, 40).map((r) => r.length), 0);
  const detected: number[] = [];

  for (let col = 0; col < colCount; col++) {
    const header = (headers[col] ?? '').trim();
    const headerHint = IPA_HEADER_RE.test(header);
    const sample = rows
      .slice(0, 40)
      .map((r) => (r[col] ?? '').trim())
      .filter(Boolean);
    if (!sample.length) {
      if (headerHint) detected.push(col);
      continue;
    }
    let validCount = 0;
    let ipaCharCount = 0;
    for (const cell of sample) {
      const bare = stripBracketsAndNormalizeIpa(cell);
      if (bare && isDirectMarkIpa(bare)) {
        validCount++;
        if (DISTINCTIVE_IPA_RE.test(bare) || /[\[［\/].+[\]］\/]/u.test(cell)) {
          ipaCharCount++;
        }
      }
    }
    const validRatio = validCount / sample.length;
    const distinctiveRatio = ipaCharCount / sample.length;
    if ((headerHint && validRatio >= 0.35) || (distinctiveRatio >= 0.45 && validRatio >= 0.5)) {
      detected.push(col);
    }
  }

  return detected;
}

/**
 * Identify spreadsheet columns that plausibly hold IPA transcriptions so the
 * "音标列" toggle only appears on relevant columns instead of every column.
 */
export function detectCandidateIpaColumns(
  headers: readonly string[],
  rows: readonly (readonly string[])[],
  autoDetectedIndices: readonly number[] = [],
): number[] {
  const colCount = Math.max(headers.length, ...rows.slice(0, 40).map((r) => r.length), 0);
  const autoSet = new Set(autoDetectedIndices);
  const candidates: number[] = [];

  for (let col = 0; col < colCount; col++) {
    if (autoSet.has(col)) {
      candidates.push(col);
      continue;
    }
    const header = (headers[col] ?? '').trim();
    const headerHint = IPA_HEADER_RE.test(header);
    const nonIpaHeader = NON_IPA_HEADER_RE.test(header);
    const sample = rows
      .slice(0, 40)
      .map((r) => (r[col] ?? '').trim())
      .filter(Boolean);
    if (!sample.length) continue;

    let validCount = 0;
    let distinctiveCount = 0;
    for (const cell of sample) {
      const bare = stripBracketsAndNormalizeIpa(cell);
      if (bare && isDirectMarkIpa(bare)) {
        validCount++;
        if (
          DISTINCTIVE_IPA_RE.test(bare) ||
          /[¹²³⁴⁵⁶⁷⁸⁹⁰]/u.test(cell) ||
          /[\[［\/].+[\]］\/]/u.test(cell)
        ) {
          distinctiveCount++;
        }
      }
    }
    if (validCount === 0) continue;

    const validRatio = validCount / sample.length;
    if (
      (headerHint && validCount >= 1 && validRatio >= 0.2) ||
      (distinctiveCount >= 1 && validRatio >= 0.25) ||
      (!nonIpaHeader && validCount >= 2 && validRatio >= 0.5)
    ) {
      candidates.push(col);
    }
  }

  return candidates;
}

function renderDocxRunsHtml(xmlBody: string): string {
  const parts: string[] = [];
  const runRe = /<w:r\b[^>]*>([\s\S]*?)<\/w:r>|<w:br\b[^>]*\/>/giu;
  for (let m = runRe.exec(xmlBody); m; m = runRe.exec(xmlBody)) {
    if (!m[1]) {
      parts.push('<br>');
      continue;
    }
    const runXml = m[1];
    const bold = /<w:b(?:\s+w:val="(?:1|true)"|\s*\/>|>)/iu.test(runXml) && !/<w:b\s+w:val="(?:0|false)"/iu.test(runXml);
    const italic = /<w:i(?:\s+w:val="(?:1|true)"|\s*\/>|>)/iu.test(runXml) && !/<w:i\s+w:val="(?:0|false)"/iu.test(runXml);
    let text = '';
    const tokenRe = /<w:t\b[^>]*>([\s\S]*?)<\/w:t>|<w:tab\b[^>]*\/>|<w:br\b[^>]*\/>/giu;
    for (let tm = tokenRe.exec(runXml); tm; tm = tokenRe.exec(runXml)) {
      if (tm[1] !== undefined) text += decodeXmlEntities(tm[1]);
      else if (tm[0].startsWith('<w:tab')) text += '\t';
      else text += '\n';
    }
    if (!text) continue;
    let html = escapeHtml(text).replace(/\n/g, '<br>');
    if (italic) html = `<em>${html}</em>`;
    if (bold) html = `<strong>${html}</strong>`;
    parts.push(html);
  }
  return parts.join('');
}

function parseDocxParagraphHtml(paraXml: string): string {
  const styleMatch = /<w:pStyle\b[^>]*w:val="([^"]+)"/iu.exec(paraXml);
  const style = (styleMatch?.[1] ?? '').toLowerCase();
  const inner = renderDocxRunsHtml(paraXml);
  if (!inner.replace(/<br>/g, '').trim()) return '';
  if (/heading1|1$/.test(style) && style.includes('head')) return `<h2>${inner}</h2>`;
  if (/heading2|2$/.test(style) && style.includes('head')) return `<h3>${inner}</h3>`;
  if (/heading3|3$/.test(style) && style.includes('head')) return `<h4>${inner}</h4>`;
  if (style === 'title') return `<h2>${inner}</h2>`;
  return `<p>${inner}</p>`;
}

function parseDocxXmlToHtml(docXml: string, footnotesXml: string | null): string {
  assertSafeXmlContent(docXml, 'word/document.xml');
  if (footnotesXml) assertSafeXmlContent(footnotesXml, 'word/footnotes.xml');

  const blocks: string[] = [];
  const bodyMatch = /<w:body\b[^>]*>([\s\S]*?)<\/w:body>/iu.exec(docXml);
  const bodyXml = bodyMatch?.[1] ?? docXml;

  // Walk top-level <w:p> and <w:tbl> inside <w:body>
  const topBlockRe = /<w:(tbl|p)\b[^>]*>[\s\S]*?<\/w:\1>/giu;
  for (let m = topBlockRe.exec(bodyXml); m; m = topBlockRe.exec(bodyXml)) {
    const tag = m[1].toLowerCase();
    const blockXml = m[0];
    if (tag === 'p') {
      const pHtml = parseDocxParagraphHtml(blockXml);
      if (pHtml) blocks.push(pHtml);
    } else if (tag === 'tbl') {
      const trs: string[] = [];
      const rowRe = /<w:tr\b[^>]*>([\s\S]*?)<\/w:tr>/giu;
      for (let rm = rowRe.exec(blockXml); rm; rm = rowRe.exec(blockXml)) {
        const tds: string[] = [];
        const cellRe = /<w:tc\b[^>]*>([\s\S]*?)<\/w:tc>/giu;
        for (let cm = cellRe.exec(rm[1]); cm; cm = cellRe.exec(rm[1])) {
          const cellParts: string[] = [];
          const pRe = /<w:p\b[^>]*>([\s\S]*?)<\/w:p>/giu;
          for (let pm = pRe.exec(cm[1]); pm; pm = pRe.exec(cm[1])) {
            const line = renderDocxRunsHtml(pm[1]);
            if (line.trim()) cellParts.push(line);
          }
          tds.push(`<td>${cellParts.join('<br>')}</td>`);
        }
        if (tds.length) trs.push(`<tr>${tds.join('')}</tr>`);
      }
      if (trs.length) blocks.push(`<table><tbody>${trs.join('')}</tbody></table>`);
    }
  }

  if (footnotesXml) {
    const notes: string[] = [];
    const fnRe = /<w:footnote\b([^>]*)>([\s\S]*?)<\/w:footnote>/giu;
    for (let m = fnRe.exec(footnotesXml); m; m = fnRe.exec(footnotesXml)) {
      const attrs = parseXmlAttributes(m[1] ?? '');
      if (attrs['w:type'] === 'separator' || attrs['w:type'] === 'continuationSeparator') continue;
      const textParts: string[] = [];
      const pRe = /<w:p\b[^>]*>([\s\S]*?)<\/w:p>/giu;
      for (let pm = pRe.exec(m[2]); pm; pm = pRe.exec(m[2])) {
        const line = renderDocxRunsHtml(pm[1]);
        if (line.trim()) textParts.push(line);
      }
      if (textParts.length) {
        notes.push(`<li>${textParts.join(' ')}</li>`);
      }
    }
    if (notes.length) {
      blocks.push(`<h3>${escapeHtml(t('explore.importer.docxFootnotesHeading'))}</h3><ol>${notes.join('')}</ol>`);
    }
  }

  return blocks.join('\n');
}

export function parseDocxBytes(bytes: Uint8Array, fileName = 'document.docx'): ExploreDocument {
  if (isOle2Binary(bytes)) {
    throw new Error(t('explore.importer.legacyDocError'));
  }
  const files = safeUnzipExplore(
    bytes,
    (lower) => lower === 'word/document.xml' || lower === 'word/footnotes.xml',
  );
  const docXml = findZipText(files, 'word/document.xml');
  if (!docXml) {
    throw new Error(t('explore.importer.docxMissingDocumentXml'));
  }
  const footnotesXml = findZipText(files, 'word/footnotes.xml');
  const rawHtml = parseDocxXmlToHtml(docXml, footnotesXml);
  const annotatedHtml = typeof document !== 'undefined'
    ? sanitizeExploreHtml(rawHtml, { annotate: true })
    : rawHtml;

  const title = fileName.replace(/\.docx$/iu, '') || t('explore.importer.docxDefaultTitle');
  return {
    id: `file-docx:${Date.now()}:${Math.random().toString(36).slice(2, 7)}`,
    title,
    subtitle: t('explore.importer.docxSubtitle'),
    source: 'file',
    sourceLabel: t('explore.importer.docxSourceLabel'),
    format: 'article',
    html: annotatedHtml || `<p>${escapeHtml(t('explore.importer.emptyDocumentText'))}</p>`,
    plainText: asPlainText(rawHtml),
    customMarks: [],
    createdAt: Date.now(),
  };
}

function parseWorksheetXml(
  sheetName: string,
  sheetXml: string,
  sharedStrings: readonly string[],
  budgetChars: { used: number },
): ExploreTableSheet {
  assertSafeXmlContent(sheetXml, sheetName);
  const rawRows: string[][] = [];
  let truncated = false;
  let totalRows = 0;

  const rowRe = /<row\b[^>]*>([\s\S]*?)<\/row>/giu;
  for (let rm = rowRe.exec(sheetXml); rm; rm = rowRe.exec(sheetXml)) {
    totalRows++;
    if (rawRows.length >= MAX_SHEET_ROWS || budgetChars.used >= MAX_TOTAL_CELL_CHARS) {
      truncated = true;
      continue;
    }
    const rowCells: string[] = [];
    let fallbackCol = 0;
    const cellRe = /<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/giu;
    for (let cm = cellRe.exec(rm[1]); cm; cm = cellRe.exec(rm[1])) {
      const attrs = parseXmlAttributes(cm[1] ?? '');
      const colIdx = attrs.r ? excelColLettersToIndex(attrs.r) : fallbackCol;
      if (colIdx < 0) continue;
      if (colIdx >= MAX_SHEET_COLS) {
        truncated = true;
        fallbackCol = colIdx + 1;
        continue;
      }
      fallbackCol = colIdx + 1;
      const body = cm[2] ?? '';
      const cellType = (attrs.t ?? '').toLowerCase();
      let value = '';
      if (cellType === 'inlinestr') {
        const isMatch = /<is\b[^>]*>([\s\S]*?)<\/is>/iu.exec(body);
        value = extractInlineXmlText(isMatch?.[1] ?? body);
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
      const trimmed = value.trim();
      budgetChars.used += trimmed.length;
      if (budgetChars.used > MAX_TOTAL_CELL_CHARS) {
        truncated = true;
        break;
      }
      while (rowCells.length <= colIdx) rowCells.push('');
      rowCells[colIdx] = trimmed;
    }
    if (rowCells.some((c) => c.length > 0)) {
      rawRows.push(rowCells);
    }
  }

  const maxCols = Math.min(MAX_SHEET_COLS, Math.max(...rawRows.map((r) => r.length), 0));
  const normalized = rawRows.map((r) => {
    const out = r.slice(0, maxCols);
    while (out.length < maxCols) out.push('');
    return out;
  });

  const headers = normalized.length > 0
    ? normalized[0].map((h, i) => h || t('explore.importer.colDefault', { index: i + 1 }))
    : [];
  const dataRows = normalized.length > 1 ? normalized.slice(1) : [];
  const ipaColumnIndices = detectIpaColumns(headers, dataRows);

  return {
    name: sheetName,
    headers,
    rows: dataRows,
    ipaColumnIndices,
    totalRows: Math.max(dataRows.length, totalRows > 0 ? totalRows - 1 : 0),
    truncated,
  };
}

export function parseXlsxBytes(bytes: Uint8Array, fileName = 'spreadsheet.xlsx'): ExploreDocument {
  if (isOle2Binary(bytes)) {
    throw new Error(t('explore.importer.legacyXlsError'));
  }
  const files = safeUnzipExplore(
    bytes,
    (lower) =>
      lower === 'xl/sharedstrings.xml' ||
      lower === 'xl/workbook.xml' ||
      lower === 'xl/_rels/workbook.xml.rels' ||
      /^xl\/worksheets\/[^/]+\.xml$/u.test(lower),
  );

  const sharedStringsXml = findZipText(files, 'xl/sharedstrings.xml');
  const sharedStrings: string[] = [];
  if (sharedStringsXml) {
    assertSafeXmlContent(sharedStringsXml, 'xl/sharedStrings.xml');
    const siRe = /<si\b[^>]*>([\s\S]*?)<\/si>/giu;
    for (let m = siRe.exec(sharedStringsXml); m; m = siRe.exec(sharedStringsXml)) {
      sharedStrings.push(extractInlineXmlText(m[1]));
    }
  }

  // Resolve sheet ordering and friendly sheet names from workbook.xml + workbook.xml.rels
  const relMap = new Map<string, string>();
  const relsXml = findZipText(files, 'xl/_rels/workbook.xml.rels');
  if (relsXml) {
    assertSafeXmlContent(relsXml, 'xl/_rels/workbook.xml.rels');
    const relRe = /<Relationship\b([^>]+)\/?>/giu;
    for (let m = relRe.exec(relsXml); m; m = relRe.exec(relsXml)) {
      const attrs = parseXmlAttributes(m[1] ?? '');
      if (attrs.Id && attrs.Target) {
        const rawTarget = attrs.Target.replace(/\\/gu, '/');
        const parts = (rawTarget.startsWith('/') ? rawTarget.slice(1) : `xl/${rawTarget}`).split('/');
        const stack: string[] = [];
        for (const part of parts) {
          if (!part || part === '.') continue;
          if (part === '..') {
            if (stack.length > 0) stack.pop();
          } else {
            stack.push(part);
          }
        }
        if (stack.length > 0) {
          relMap.set(attrs.Id, stack.join('/').toLowerCase());
        }
      }
    }
  }

  const orderedTargets: Array<{ name: string; path: string }> = [];
  const workbookXml = findZipText(files, 'xl/workbook.xml');
  if (workbookXml) {
    assertSafeXmlContent(workbookXml, 'xl/workbook.xml');
    const sheetRe = /<sheet\b([^>]+)\/?>/giu;
    for (let m = sheetRe.exec(workbookXml); m; m = sheetRe.exec(workbookXml)) {
      const attrs = parseXmlAttributes(m[1] ?? '');
      const name = attrs.name || t('explore.importer.sheetDefault', { index: orderedTargets.length + 1 });
      const rId = attrs['r:id'] ?? '';
      const mapped = relMap.get(rId);
      if (mapped) orderedTargets.push({ name, path: mapped });
    }
  }

  if (!orderedTargets.length) {
    const fallbackPaths = Object.keys(files)
      .filter((k) => /^xl\/worksheets\/[^/]+\.xml$/iu.test(k))
      .sort((a, b) => a.localeCompare(b));
    fallbackPaths.forEach((p, idx) =>
      orderedTargets.push({ name: t('explore.importer.sheetDefault', { index: idx + 1 }), path: p.toLowerCase() }),
    );
  }

  if (!orderedTargets.length) {
    throw new Error(t('explore.importer.xlsxNoSheets'));
  }

  const warnings: string[] = [];
  const targetsToRead = orderedTargets.slice(0, MAX_XLSX_SHEETS);
  if (orderedTargets.length > MAX_XLSX_SHEETS) {
    warnings.push(t('explore.importer.xlsxTooManySheets', { total: orderedTargets.length, max: MAX_XLSX_SHEETS }));
  }

  const sheets: ExploreTableSheet[] = [];
  const budgetChars = { used: 0 };
  for (const target of targetsToRead) {
    const xml = findZipText(files, target.path);
    if (!xml) continue;
    const sheet = parseWorksheetXml(target.name, xml, sharedStrings, budgetChars);
    if (sheet.truncated) {
      warnings.push(
        t('explore.importer.xlsxSheetTruncated', { name: sheet.name, rows: MAX_SHEET_ROWS, cols: MAX_SHEET_COLS }),
      );
    }
    sheets.push(sheet);
  }

  if (!sheets.length) {
    throw new Error(t('explore.importer.xlsxEmptySheets'));
  }

  const first = sheets[0];
  const plainLines = [
    first.headers.join('\t'),
    ...first.rows.slice(0, 200).map((r) => r.join('\t')),
  ];

  return {
    id: `file-xlsx:${Date.now()}:${Math.random().toString(36).slice(2, 7)}`,
    title: fileName.replace(/\.xlsx$/iu, '') || t('explore.importer.xlsxDefaultTitle'),
    subtitle: t('explore.importer.xlsxSubtitle', { count: sheets.length }),
    source: 'file',
    sourceLabel: t('explore.importer.xlsxSourceLabel'),
    format: 'table',
    html: '',
    plainText: plainLines.join('\n'),
    sheets,
    warnings: warnings.length ? warnings : undefined,
    customMarks: [],
    createdAt: Date.now(),
  };
}

export function decodeTextWithFallback(bytes: Uint8Array): string {
  // Strip UTF-8 BOM if present
  if (bytes.byteLength >= 3 && bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf) {
    return new TextDecoder('utf-8').decode(bytes.subarray(3));
  }
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    try {
      return new TextDecoder('gb18030').decode(bytes);
    } catch {
      return new TextDecoder('utf-8').decode(bytes);
    }
  }
}

export function parseDelimitedRecords(text: string, delimiter: ',' | '\t'): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let inQuotes = false;

  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i++;
        } else {
          inQuotes = false;
        }
      } else {
        field += ch;
      }
      continue;
    }
    if (ch === '"' && field.length === 0) {
      inQuotes = true;
      continue;
    }
    if (ch === delimiter) {
      row.push(field.trim());
      field = '';
      continue;
    }
    if (ch === '\r' || ch === '\n') {
      if (ch === '\r' && text[i + 1] === '\n') i++;
      row.push(field.trim());
      if (row.some((c) => c.length > 0)) rows.push(row);
      row = [];
      field = '';
      continue;
    }
    field += ch;
  }
  row.push(field.trim());
  if (row.some((c) => c.length > 0)) rows.push(row);
  return rows;
}

export function parseCsvTsvBytes(bytes: Uint8Array, fileName: string, delimiter?: ',' | '\t'): ExploreDocument {
  const text = decodeTextWithFallback(bytes);
  const guessedDelimiter: ',' | '\t' =
    delimiter ??
    (/\.tsv$/iu.test(fileName)
      ? '\t'
      : (text.split(/\r?\n/, 1)[0] ?? '').includes('\t')
        ? '\t'
        : ',');
  const parsedRows = parseDelimitedRecords(text, guessedDelimiter);
  const warnings: string[] = [];
  let truncated = false;
  let limited = parsedRows;
  if (parsedRows.length > MAX_SHEET_ROWS + 1) {
    limited = parsedRows.slice(0, MAX_SHEET_ROWS + 1);
    truncated = true;
    warnings.push(t('explore.importer.csvTruncated', { total: parsedRows.length - 1, max: MAX_SHEET_ROWS }));
  }
  const maxCols = Math.min(MAX_SHEET_COLS, Math.max(...limited.map((r) => r.length), 0));
  const padded = limited.map((r) => {
    const row = r.slice(0, maxCols);
    while (row.length < maxCols) row.push('');
    return row;
  });
  const headers = padded[0] ? padded[0].map((h, i) => h || t('explore.importer.colDefault', { index: i + 1 })) : [];
  const dataRows = padded.slice(1);
  const sheet: ExploreTableSheet = {
    name: fileName.replace(/\.(?:csv|tsv)$/iu, '') || t('explore.importer.csvDefaultSheetName'),
    headers,
    rows: dataRows,
    ipaColumnIndices: detectIpaColumns(headers, dataRows),
    totalRows: Math.max(0, parsedRows.length - 1),
    truncated,
  };
  return {
    id: `file-table:${Date.now()}:${Math.random().toString(36).slice(2, 7)}`,
    title: fileName.replace(/\.(?:csv|tsv)$/iu, '') || t('explore.importer.csvDefaultTitle'),
    subtitle: t('explore.importer.csvSubtitle', { rows: sheet.rows.length, cols: sheet.headers.length }),
    source: 'file',
    sourceLabel: guessedDelimiter === '\t' ? t('explore.importer.tsvSourceLabel') : t('explore.importer.csvSourceLabel'),
    format: 'table',
    html: '',
    plainText: text.slice(0, 50_000),
    sheets: [sheet],
    warnings: warnings.length ? warnings : undefined,
    customMarks: [],
    createdAt: Date.now(),
  };
}

function renderInlineMarkdownSafe(raw: string): string {
  // Escape HTML first so arbitrary tags cannot inject into output
  let s = escapeHtml(raw);
  // Protect inline code spans first
  const codeSlots: string[] = [];
  s = s.replace(/`([^`\r\n]+)`/gu, (_m, code: string) => {
    const token = `\u0000CODE${codeSlots.length}\u0000`;
    codeSlots.push(`<code>${code}</code>`);
    return token;
  });
  // Protect links [label](https://...)
  s = s.replace(/\[([^\]]+)\]\((https:\/\/[^\s)]+)\)/gu, (_m, label: string, href: string) => {
    return `<a href="${href}" target="_blank" rel="noopener noreferrer">${label}</a>`;
  });
  // Bold (**text**)
  s = s.replace(/\*\*([^\r\n*][^\r\n]*?)\*\*/gu, '<strong>$1</strong>');
  // Italic (*text*) ONLY when strictly non-reconstruction: do not match `*kˤron` or `*p-` tokens
  // Require spaces/punctuation boundary or Chinese context and no IPA-combining/glottalized prefix after leading `*`
  s = s.replace(
    /(?<![\w\p{Script=Latin}ɐ-ʯ*])\*([^\s*][^*\r\n]{1,120}?[^\s*])\*(?![\w\p{Script=Latin}ɐ-ʯ*])/gu,
    (full, inner: string) => {
      // Historical linguistics reconstructions often look like `*kˤron`, `*bˤra`, `*-s`, `*p-t`
      if (/^[-\p{Script=Latin}ɐ-ʯˤʰʷʲˀʔ]+$/u.test(inner) && /[ɐ-ʯˤʰʷʲˀʔ⁻]/u.test(inner)) {
        return full;
      }
      return `<em>${inner}</em>`;
    },
  );
  s = s.replace(/\u0000CODE(\d+)\u0000/gu, (_m, idx: string) => codeSlots[Number(idx)] ?? '');
  return s;
}

export function markdownToSafeHtml(md: string): string {
  const lines = md.replace(/\r\n?/gu, '\n').split('\n');
  const out: string[] = [];
  let i = 0;

  while (i < lines.length) {
    const line = lines[i];
    if (!line.trim()) {
      i++;
      continue;
    }
    if (line.trim().startsWith('```')) {
      const codeLines: string[] = [];
      i++;
      while (i < lines.length && !lines[i].trim().startsWith('```')) {
        codeLines.push(escapeHtml(lines[i]));
        i++;
      }
      i++;
      out.push(`<pre><code>${codeLines.join('\n')}</code></pre>`);
      continue;
    }
    const headingMatch = line.match(/^(#{1,4})\s+(.+)$/u);
    if (headingMatch) {
      const level = Math.min(4, Math.max(2, headingMatch[1].length + 1));
      out.push(`<h${level}>${renderInlineMarkdownSafe(headingMatch[2].trim())}</h${level}>`);
      i++;
      continue;
    }
    if (/^>\s?/.test(line)) {
      const quoteLines: string[] = [];
      while (i < lines.length && /^>\s?/.test(lines[i])) {
        quoteLines.push(renderInlineMarkdownSafe(lines[i].replace(/^>\s?/, '')));
        i++;
      }
      out.push(`<blockquote><p>${quoteLines.join('<br>')}</p></blockquote>`);
      continue;
    }
    if (/^[-*+]\s+/.test(line)) {
      const items: string[] = [];
      while (i < lines.length && /^[-*+]\s+/.test(lines[i])) {
        items.push(`<li>${renderInlineMarkdownSafe(lines[i].replace(/^[-*+]\s+/, ''))}</li>`);
        i++;
      }
      out.push(`<ul>${items.join('')}</ul>`);
      continue;
    }
    // Markdown pipe table
    if (
      line.includes('|') &&
      i + 1 < lines.length &&
      /^\s*\|?\s*[:\-]+\s*\|/.test(lines[i + 1])
    ) {
      const splitPipeRow = (rawRow: string) =>
        rawRow
          .replace(/^\s*\||\|\s*$/g, '')
          .split('|')
          .map((c) => renderInlineMarkdownSafe(c.trim()));
      const headers = splitPipeRow(line);
      i += 2;
      const bodyRows: string[] = [];
      while (i < lines.length && lines[i].includes('|') && lines[i].trim()) {
        const cols = splitPipeRow(lines[i]);
        bodyRows.push(`<tr>${cols.map((c) => `<td>${c}</td>`).join('')}</tr>`);
        i++;
      }
      out.push(
        `<table><thead><tr>${headers.map((h) => `<th>${h}</th>`).join('')}</tr></thead><tbody>${bodyRows.join('')}</tbody></table>`,
      );
      continue;
    }
    // Paragraph
    const paraLines: string[] = [];
    while (
      i < lines.length &&
      lines[i].trim() &&
      !lines[i].trim().startsWith('```') &&
      !/^#{1,4}\s+/.test(lines[i]) &&
      !/^>\s?/.test(lines[i]) &&
      !/^[-*+]\s+/.test(lines[i])
    ) {
      paraLines.push(renderInlineMarkdownSafe(lines[i]));
      i++;
    }
    out.push(`<p>${paraLines.join('<br>')}</p>`);
  }

  return out.join('\n');
}

export function parseMarkdownDocument(text: string, title?: string): ExploreDocument {
  const rawHtml = markdownToSafeHtml(text);
  const annotatedHtml = typeof document !== 'undefined'
    ? sanitizeExploreHtml(rawHtml, { annotate: true })
    : rawHtml;
  return {
    id: `doc-md:${Date.now()}:${Math.random().toString(36).slice(2, 7)}`,
    title: title || t('explore.importer.mdDefaultTitle'),
    subtitle: t('explore.importer.mdSubtitle'),
    source: 'file',
    sourceLabel: t('explore.importer.mdSourceLabel'),
    format: 'markdown',
    html: annotatedHtml || `<p>${escapeHtml(t('explore.importer.emptyContentText'))}</p>`,
    plainText: text,
    customMarks: [],
    createdAt: Date.now(),
  };
}

export function parsePlainOrHtmlDocument(
  rawText: string,
  opts: { title: string; source: ExploreDocument['source']; sourceLabel: string; url?: string; isHtml?: boolean; stripWikiClutter?: boolean },
): ExploreDocument {
  const cleanHtml = opts.isHtml
    ? sanitizeExploreHtml(rawText, {
        annotate: true,
        baseUrl: opts.url,
        stripWikiClutter: opts.stripWikiClutter,
      })
    : sanitizeExploreHtml(rawText, { annotate: true, plain: true });

  return {
    id: `doc:${Date.now()}:${Math.random().toString(36).slice(2, 7)}`,
    title: opts.title,
    source: opts.source,
    sourceLabel: opts.sourceLabel,
    format: opts.isHtml ? 'html' : 'text',
    url: opts.url,
    html: cleanHtml || `<p>${escapeHtml(t('explore.importer.emptyContentText'))}</p>`,
    plainText: opts.isHtml ? asPlainText(cleanHtml) : rawText,
    customMarks: [],
    createdAt: Date.now(),
  };
}

export async function importExploreFile(
  file: File,
  onProgress?: (message: string, ratio?: number) => void,
  signal?: AbortSignal,
): Promise<ExploreDocument> {
  if (file.size > MAX_FILE_BYTES) {
    throw new Error(t('explore.importer.fileTooLarge', { maxMb: (MAX_FILE_BYTES / (1024 * 1024)).toFixed(0) }));
  }
  const bytes = new Uint8Array(await file.arrayBuffer());
  signal?.throwIfAborted();
  const name = file.name || 'untitled';
  const ext = name.split('.').pop()?.toLowerCase() ?? '';

  if (ext === 'pdf') {
    onProgress?.(t('explore.importer.loadingPdfEngine'), 0.05);
    const { importPdfBytes } = await import('./pdf-import');
    return await importPdfBytes(bytes, name, { onProgress, signal });
  }
  if (ext === 'doc' || ext === 'xls') {
    throw new Error(t('explore.importer.legacyOfficeError', { ext }));
  }
  if (ext === 'docx') {
    onProgress?.(t('explore.importer.parsingDocx'), 0.4);
    return parseDocxBytes(bytes, name);
  }
  if (ext === 'xlsx') {
    onProgress?.(t('explore.importer.parsingXlsx'), 0.4);
    return parseXlsxBytes(bytes, name);
  }
  if (ext === 'csv' || ext === 'tsv') {
    return parseCsvTsvBytes(bytes, name, ext === 'tsv' ? '\t' : ',');
  }
  if (ext === 'md' || ext === 'markdown') {
    return {
      ...parseMarkdownDocument(decodeTextWithFallback(bytes), name.replace(/\.(?:md|markdown)$/iu, '')),
      sourceLabel: t('explore.importer.mdFileSourceLabel'),
    };
  }
  if (ext === 'html' || ext === 'htm') {
    const html = decodeTextWithFallback(bytes);
    const titleMatch = html.match(/<title\b[^>]*>([\s\S]*?)<\/title>/iu);
    const title = titleMatch ? decodeXmlEntities(titleMatch[1]).trim() : name.replace(/\.(?:html|htm)$/iu, '');
    return parsePlainOrHtmlDocument(html, {
      title: title || name,
      source: 'file',
      sourceLabel: t('explore.importer.htmlFileSourceLabel'),
      isHtml: true,
    });
  }
  if (ext === 'txt' || ext === 'text' || ext === 'log' || ext === '') {
    const text = decodeTextWithFallback(bytes);
    return parsePlainOrHtmlDocument(text, {
      title: name.replace(/\.txt$/iu, ''),
      source: 'file',
      sourceLabel: t('explore.importer.txtFileSourceLabel'),
      isHtml: false,
    });
  }
  throw new Error(t('explore.importer.unsupportedFileExt', { ext }));
}
