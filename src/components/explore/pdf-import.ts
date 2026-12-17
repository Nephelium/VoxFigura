import workerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import { t } from '@/i18n';
import { publicAssetUrl } from '@/utils/asset-url';
import {
  sanitizeExploreHtml,
  type ExploreDocument,
  type ExplorePdfPageBlock,
} from './explore-content';

interface PdfTextSpan {
  str: string;
  x: number;
  y: number;
  width: number;
  height: number;
}

const MAX_PDF_EXTRACT_PAGES = 200;
const IPA_MODIFIER_HEAD_RE = /^[\p{M}ʰʱʲʷˠˤˡⁿ̚ːˑ˥˦˧˨˩¹²³⁴⁵⁶⁷⁸⁹⁰]/u;
const IPA_COMBINING_TAIL_RE = /[\p{M}]$/u;

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

function glueSpansOnLine(spans: PdfTextSpan[]): string {
  if (!spans.length) return '';
  const sorted = [...spans].sort((a, b) => a.x - b.x);
  let out = sorted[0].str;
  let prev = sorted[0];

  for (let i = 1; i < sorted.length; i++) {
    const cur = sorted[i];
    const prevRight = prev.x + Math.max(0, prev.width);
    const gap = cur.x - prevRight;
    const fontSize = Math.max(6, Math.min(24, prev.height || cur.height || 10));

    if (
      IPA_MODIFIER_HEAD_RE.test(cur.str) ||
      IPA_COMBINING_TAIL_RE.test(prev.str) ||
      gap <= fontSize * 0.22
    ) {
      out += cur.str;
    } else if (gap > fontSize * 0.95 && !/\s$/u.test(out) && !/^\s/u.test(cur.str)) {
      out += ' ' + cur.str;
    } else if (!/\s$/u.test(out) && !/^\s/u.test(cur.str)) {
      out += ' ' + cur.str;
    } else {
      out += cur.str;
    }
    prev = cur;
  }
  return out;
}

function groupColumnLines(spans: PdfTextSpan[]): Array<{ y: number; text: string; height: number }> {
  if (!spans.length) return [];
  const byY = [...spans].sort((a, b) => b.y - a.y || a.x - b.x);
  const lines: Array<{ y: number; items: PdfTextSpan[]; height: number }> = [];

  for (const span of byY) {
    if (!span.str) continue;
    const h = Math.max(6, span.height || 10);
    const last = lines.at(-1);
    if (last && Math.abs(last.y - span.y) <= Math.max(last.height, h) * 0.45) {
      last.items.push(span);
      last.height = Math.max(last.height, h);
    } else {
      lines.push({ y: span.y, items: [span], height: h });
    }
  }

  return lines
    .map((line) => ({
      y: line.y,
      text: glueSpansOnLine(line.items).trim(),
      height: line.height,
    }))
    .filter((line) => line.text.length > 0);
}

function splitTwoColumnsIfPresent(spans: PdfTextSpan[], pageWidth: number): PdfTextSpan[][] {
  if (spans.length < 18 || pageWidth <= 120) return [spans];
  const mid = pageWidth * 0.5;
  const bandMin = pageWidth * 0.42;
  const bandMax = pageWidth * 0.58;

  let leftCount = 0;
  let rightCount = 0;
  let crossMidCount = 0;
  for (const s of spans) {
    const right = s.x + s.width;
    if (right <= bandMax && s.x < mid) leftCount++;
    else if (s.x >= bandMin && right > mid) rightCount++;
    else if (s.x < bandMin && right > bandMax) crossMidCount++;
  }

  if (leftCount >= 8 && rightCount >= 8 && crossMidCount <= Math.max(3, spans.length * 0.06)) {
    const leftSpans = spans.filter((s) => s.x + s.width * 0.5 <= mid);
    const rightSpans = spans.filter((s) => s.x + s.width * 0.5 > mid);
    return [leftSpans, rightSpans];
  }
  return [spans];
}

function buildParagraphsFromLines(lines: Array<{ y: number; text: string; height: number }>): string[] {
  if (!lines.length) return [];
  const paragraphs: string[] = [];
  let buf = lines[0].text;
  let prevY = lines[0].y;
  let prevHeight = lines[0].height;

  for (let i = 1; i < lines.length; i++) {
    const cur = lines[i];
    const deltaY = prevY - cur.y;
    const isNewPara = deltaY > Math.max(prevHeight, cur.height, 9) * 1.55 || deltaY < -prevHeight * 2;
    if (isNewPara) {
      paragraphs.push(buf);
      buf = cur.text;
    } else if (/^[A-Za-z].*-$/u.test(buf) && /^[A-Za-z]/u.test(cur.text)) {
      buf = buf.slice(0, -1) + cur.text;
    } else if (
      /[\u4e00-\u9fff]$/u.test(buf) &&
      /^[\u4e00-\u9fff]/u.test(cur.text)
    ) {
      buf += cur.text;
    } else {
      buf += ' ' + cur.text;
    }
    prevY = cur.y;
    prevHeight = cur.height;
  }
  if (buf) paragraphs.push(buf);
  return paragraphs;
}

export async function importPdfBytes(
  bytes: Uint8Array,
  fileName = 'document.pdf',
  opts?: { onProgress?: (message: string, ratio?: number) => void; signal?: AbortSignal },
): Promise<ExploreDocument> {
  const pdfjs = await import('pdfjs-dist');
  pdfjs.GlobalWorkerOptions.workerSrc = workerUrl;

  const cMapUrl = publicAssetUrl('/assets/pdfjs-cmaps/');
  const docParams: Record<string, unknown> = {
    data: bytes,
    isEvalSupported: false,
    disableFontFace: true,
    useSystemFonts: false,
    cMapUrl,
    cMapPacked: true,
  };
  opts?.signal?.throwIfAborted();
  const loadingTask = pdfjs.getDocument(docParams as Parameters<typeof pdfjs.getDocument>[0]);

  const abortListener = () => {
    void loadingTask.destroy();
  };
  opts?.signal?.addEventListener('abort', abortListener, { once: true });

  try {
    const doc = await loadingTask.promise;
    opts?.signal?.throwIfAborted();

    const totalPages = doc.numPages;
    const pagesToExtract = Math.min(totalPages, MAX_PDF_EXTRACT_PAGES);
    const warnings: string[] = [];
    if (totalPages > MAX_PDF_EXTRACT_PAGES) {
      warnings.push(t('explore.importer.pdfTruncated', { total: totalPages, max: MAX_PDF_EXTRACT_PAGES }));
    }

    const pageBlocks: ExplorePdfPageBlock[] = [];
    let totalChars = 0;
    let suspectGarbleChars = 0;

    for (let pageNum = 1; pageNum <= pagesToExtract; pageNum++) {
      opts?.signal?.throwIfAborted();
      opts?.onProgress?.(t('explore.importer.pdfProgress', { page: pageNum, total: pagesToExtract }), pageNum / pagesToExtract);

      const page = await doc.getPage(pageNum);
      try {
        const viewport = page.getViewport({ scale: 1 });
        const textContent = await page.getTextContent();

        const spans: PdfTextSpan[] = [];
        for (const item of textContent.items) {
          if (!('str' in item) || typeof item.str !== 'string') continue;
          const t = item.transform;
          const x = Array.isArray(t) ? Number(t[4] ?? 0) : 0;
          const y = Array.isArray(t) ? Number(t[5] ?? 0) : 0;
          const h = Array.isArray(t) ? Math.abs(Number(t[3] ?? 10)) : Number(item.height || 10);
          spans.push({
            str: item.str,
            x,
            y,
            width: Number(item.width || 0),
            height: h,
          });
        }

        const columns = splitTwoColumnsIfPresent(spans, viewport.width);
        const paragraphs = columns.flatMap((col) => buildParagraphsFromLines(groupColumnLines(col)));
        const plainText = paragraphs.join('\n\n');

        for (const ch of plainText) {
          if (!/\s/u.test(ch)) {
            totalChars++;
            const code = ch.codePointAt(0) ?? 0;
            if (code === 0xfffd || (code >= 0xe000 && code <= 0xf8ff)) {
              suspectGarbleChars++;
            }
          }
        }

        const rawPageHtml = paragraphs.length
          ? paragraphs.map((p) => `<p>${escapeHtml(p)}</p>`).join('')
          : `<p class="muted">${escapeHtml(t('explore.importer.pdfNoTextLayer'))}</p>`;
        const annotatedPageHtml = sanitizeExploreHtml(rawPageHtml, { annotate: true });
        const ipaCount = (annotatedPageHtml.match(/class="ex-ipa-mark"/gu) ?? []).length;

        pageBlocks.push({
          pageNumber: pageNum,
          html: annotatedPageHtml,
          plainText,
          ipaCount,
        });
      } finally {
        page.cleanup?.();
      }
    }

    const avgCharsPerPage = pagesToExtract > 0 ? totalChars / pagesToExtract : 0;
    if (avgCharsPerPage < 20) {
      warnings.push(t('explore.importer.pdfScannedWarn'));
    } else if (totalChars > 0 && suspectGarbleChars / totalChars > 0.05) {
      warnings.push(t('explore.importer.pdfLegacyFontWarn'));
    }

    const combinedHtml = pageBlocks
      .map((p) => `<section class="ex-pdf-page" data-pdf-page="${p.pageNumber}"><h3>${escapeHtml(t('explore.importer.pdfPageHeading', { page: p.pageNumber }))}</h3>${p.html}</section>`)
      .join('');

    return {
      id: `file-pdf:${Date.now()}:${Math.random().toString(36).slice(2, 7)}`,
      title: fileName.replace(/\.pdf$/iu, '') || t('explore.importer.pdfDefaultTitle'),
      subtitle: t('explore.importer.pdfSubtitle', { total: totalPages }),
      source: 'file',
      sourceLabel: t('explore.importer.pdfSourceLabel'),
      format: 'pdf',
      html: combinedHtml,
      plainText: pageBlocks.map((p) => p.plainText).filter(Boolean).join('\n\n'),
      pdfMeta: {
        totalPages,
        extractedPages: pagesToExtract,
        pages: pageBlocks,
        warnings,
      },
      warnings: warnings.length ? warnings : undefined,
      customMarks: [],
      createdAt: Date.now(),
    };
  } finally {
    opts?.signal?.removeEventListener('abort', abortListener);
    void loadingTask.destroy();
  }
}
