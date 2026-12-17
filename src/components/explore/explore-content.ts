import { stripExtIpaPauses } from '@vocalcut/g2p';
import { t } from '@/i18n';
import { splitIpaToPhonemes } from '@/components/research/research-utils';
import { parseVoqsScopedText } from '@/data/voqs-parser';
import { findMathSpans, makePendingMathElement, preserveHtmlEquations } from './explore-math';

export type SourceSound = { start: number; text: string; ipa: string; inferred?: boolean };
export type ModelSound = { quote: string; ipa: string };

export interface CustomIpaMark {
  id: string;
  text: string;
  ipa: string;
  occurrence: number;
  pageNumber?: number;
  editedAt: number;
}

export interface ExploreTableSheet {
  name: string;
  headers: string[];
  rows: string[][];
  ipaColumnIndices: number[];
  totalRows: number;
  truncated?: boolean;
}

export interface ExplorePdfPageBlock {
  pageNumber: number;
  html: string;
  plainText: string;
  ipaCount: number;
}

export interface ExplorePdfMeta {
  totalPages: number;
  extractedPages: number;
  pages: ExplorePdfPageBlock[];
  warnings: string[];
}

export type ExploreDocumentSource = 'showcase' | 'file' | 'paste' | 'wiki' | 'url' | 'dictionary';
export type ExploreDocumentFormat = 'article' | 'pdf' | 'table' | 'markdown' | 'html' | 'text';

export interface ExploreDocument {
  id: string;
  title: string;
  subtitle?: string;
  source: ExploreDocumentSource;
  sourceLabel: string;
  format: ExploreDocumentFormat;
  url?: string;
  html: string;
  plainText: string;
  sheets?: ExploreTableSheet[];
  pdfMeta?: ExplorePdfMeta;
  customMarks: CustomIpaMark[];
  warnings?: string[];
  createdAt: number;
}

const IPA_BODY_RE = /^[\p{Script=Latin}\p{M}ɐ-ʯʰ-˿\u1D00-\u1DBF\uA700-\uA71Fʘǀǁǂǃ¡βθχφγεδλσ¹²³⁴⁵⁶⁷⁸⁹⁰0-9.·‿↗↘↑↓,|‖()（）\-–⁻→~*◌ \t]+$/u;
const MARKED_IPA_RE = /\[([^\[\]\r\n]{1,480})\]|(?<![\w/:])\/\/([^/\r\n]{1,480})\/\/(?![\w/])|(?<![\w/:])\/([^/\r\n]{1,480})\/(?![\w/])/gu;
// Standard IPA avoids Unicode uppercase letters (small capitals like ᴀ/ɪ/ɴ are category Ll);
// rejecting uppercase letters & leading digits filters out bibliography tags ([J]/[M]),
// acronyms ([PDF]/[F1]/[VOT]), Roman numerals ([I]/[IV]), and numbered citations ([1a]).
const NON_IPA_AUTO_TOKEN_RE = /\p{Lu}|^[0-9]/u;

export function asPlainText(html: string): string {
  if (typeof document === 'undefined') {
    return html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
  }
  const template = document.createElement('template');
  template.innerHTML = html;
  template.content.querySelectorAll('script,style,iframe,template,noscript').forEach((node) => node.remove());
  preserveHtmlEquations(template.content);
  template.content.querySelectorAll('math').forEach((node) => node.remove());
  template.content.querySelectorAll('br').forEach((node) => node.replaceWith('\n'));
  template.content.querySelectorAll('p,li,blockquote,h1,h2,h3,h4,tr,div,figcaption').forEach((node) => node.append('\n'));
  return (template.content.textContent ?? '').trim();
}

export function stripVoqsTagsForPreview(raw: string): string {
  const text = raw.trim();
  if (!text.includes('{') && !text.includes('}')) return text;
  const parsed = parseVoqsScopedText(`[${text}]`);
  return parsed.plainText.replace(/[\[\]［］]/gu, ' ').replace(/\s+/g, ' ').trim();
}

/**
 * Normalize dialectology tone-sandhi notation (e.g. `si²¹³-³³ kan⁵⁵` -> `si³³ kan⁵⁵`)
 * and syllable hyphens (`sî-kan` -> `sî kan`) before phoneme segmentation or synthesis.
 */
export function normalizeSourceIpa(raw: string): string {
  return raw
    .trim()
    .replace(/\u25cc/gu, '')
    .replace(/\*/gu, '')
    .replace(/[\uA700-\uA711\uA717-\uA71F]+/gu, '')
    .replaceAll('φ', 'ɸ')
    .replaceAll('γ', 'ɣ')
    .replaceAll('ε', 'ɛ')
    .replace(/([¹²³⁴⁵⁶⁷⁸⁹⁰0-9˥˦˧˨˩꜒-꜖]+)\s*[-–⁻→]\s*([¹²³⁴⁵⁶⁷⁸⁹⁰0-9˥˦˧˨˩꜒-꜖]+)/gu, '$2')
    .replace(/[-–⁻→~]+/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function validIpa(ipa: string): boolean {
  if (!ipa || ipa.length > 480) return false;
  let plain = ipa.trim();
  if (plain.includes('{') || plain.includes('}')) {
    if (!plain.includes('{') || !plain.includes('}')) return false;
    try {
      const parsed = parseVoqsScopedText(`[${plain}]`);
      if (parsed.skippedSymbols.length > 0 || !parsed.chunks.some((c) => c.state !== null)) {
        return false;
      }
      plain = parsed.plainText.replace(/[\[\]［］]/gu, ' ').replace(/\s+/g, ' ').trim();
    } catch {
      return false;
    }
  }
  if (!plain || !IPA_BODY_RE.test(plain) || NON_IPA_AUTO_TOKEN_RE.test(plain)) return false;
  const normalized = normalizeSourceIpa(stripExtIpaPauses(plain));
  if (!normalized) return false;
  const phones = splitIpaToPhonemes(normalized);
  return (
    phones.length > 0 &&
    phones.length <= 160 &&
    phones.every((phone) => /^[\p{Script=Latin}ɐ-ʯ\u1D00-\u1DBFʘǀǁǂǃ¡βθχφγεδλσ]/u.test(phone))
  );
}

export function stripBracketsAndNormalizeIpa(raw: string): string {
  const trimmed = raw.trim();
  const unwrapped = trimmed.replace(/^[\[［\/]+|[\]］\/]+$/gu, '').trim();
  return normalizeSourceIpa(unwrapped);
}

export function isDirectMarkIpa(raw: string): boolean {
  const ipa = stripBracketsAndNormalizeIpa(raw);
  return Boolean(ipa && validIpa(ipa));
}

export function readModelSounds(output: string, source: string): ModelSound[] {
  let parsed: unknown;
  try {
    parsed = JSON.parse(output.trim().replace(/^```(?:json)?\s*|\s*```$/gi, ''));
  } catch {
    return [];
  }
  if (!Array.isArray(parsed)) return [];
  const unique = new Map<string, ModelSound>();
  const outsideTranscriptions = source.split(MARKED_IPA_RE).filter((_, index) => index % 4 === 0);
  for (const item of parsed.slice(0, 32)) {
    if (!item || typeof item !== 'object') continue;
    const rec = item as Record<string, unknown>;
    if (typeof rec.quote !== 'string' || typeof rec.ipa !== 'string') continue;
    const quote = rec.quote.trim();
    const ipa = rec.ipa.trim().replace(/^(?:\[|\/{1,2})|(?:\]|\/{1,2})$/g, '').trim();
    if (!quote || quote.length > 244 || !source.includes(quote) || !validIpa(ipa)) continue;
    if (!/^(?:\[|\/{1,2})/u.test(quote) && !outsideTranscriptions.some((part) => part.includes(quote))) continue;
    if (!unique.has(quote)) unique.set(quote, { quote, ipa });
  }
  return [...unique.values()];
}

export function findSourceSounds(text: string): SourceSound[] {
  const found: SourceSound[] = [];
  for (const match of text.matchAll(MARKED_IPA_RE)) {
    const ipa = (match[1] ?? match[2] ?? match[3]).trim();
    if (validIpa(ipa) && match.index !== undefined) {
      found.push({ start: match.index, text: match[0], ipa });
    }
  }
  return found;
}

const ALLOWED_TAGS = new Set([
  'H1', 'H2', 'H3', 'H4', 'H5', 'H6',
  'P', 'BR', 'HR', 'STRONG', 'B', 'I', 'EM',
  'UL', 'OL', 'LI', 'BLOCKQUOTE', 'FIGURE', 'FIGCAPTION',
  'A', 'SUB', 'SUP', 'CODE', 'PRE',
  'TABLE', 'THEAD', 'TBODY', 'TFOOT', 'TR', 'TH', 'TD', 'CAPTION',
  'SECTION', 'ARTICLE',
]);

const WIKI_CLUTTER_SELECTOR = [
  '.mw-editsection',
  '.reference',
  '.mw-references-wrap',
  '.navbox',
  '.vertical-navbox',
  '.ambox',
  '.mbox-small',
  '.hatnote',
  '.shortdescription',
  '.sistersitebox',
  '.noprint',
  '.audiotable',
  '.audiofile',
  '.audiometa',
  '.mw-tmh-player',
  '.mw-collapsible-toggle',
  '.zhpron-toggle',
  '.spoken-wikipedia',
  '.sister-wikipedia',
  '.sister-project',
].join(',');

export function sanitizeExploreHtml(
  raw: string,
  opts?: {
    annotate?: boolean;
    modelSounds?: ModelSound[];
    plain?: boolean;
    baseUrl?: string;
    stripWikiClutter?: boolean;
  },
): string {
  const annotate = opts?.annotate ?? true;
  const modelSounds = opts?.modelSounds ?? [];
  const plain = opts?.plain ?? false;
  const baseUrl = opts?.baseUrl || 'https://localhost/';

  const template = document.createElement('template');
  if (plain) {
    const paragraphs = raw.split(/\r?\n\r?\n+/).map((p) => p.trim()).filter(Boolean);
    if (paragraphs.length > 1) {
      for (const para of paragraphs) {
        const pEl = document.createElement('p');
        pEl.textContent = para;
        template.content.append(pEl);
      }
    } else {
      const pEl = document.createElement('p');
      pEl.textContent = raw;
      template.content.append(pEl);
    }
  } else {
    template.innerHTML = raw;
  }

  template.content
    .querySelectorAll('script,style,iframe,audio,video,object,embed,form,input,button,svg,template,noscript')
    .forEach((node) => node.remove());

  if (opts?.stripWikiClutter) {
    template.content.querySelectorAll(WIKI_CLUTTER_SELECTOR).forEach((node) => node.remove());
    template.content.querySelectorAll('li, tr').forEach((node) => {
      const text = (node.textContent ?? '').replace(/\s+/g, ' ').trim();
      if (/^Audio\b.*\(file\)\s*$/i.test(text) || (!text && !node.querySelector('img'))) {
        node.remove();
      }
    });
  }

  preserveHtmlEquations(template.content);
  template.content.querySelectorAll('math').forEach((node) => node.remove());

  for (const el of [...template.content.querySelectorAll('*')]) {
    if (el.tagName === 'IMG') {
      const alt = el.getAttribute('alt')?.trim();
      el.replaceWith(alt ? t('explore.content.imgAlt', { alt }) : '');
      continue;
    }
    if (!ALLOWED_TAGS.has(el.tagName)) {
      el.replaceWith(...el.childNodes);
      continue;
    }
    const hrefRaw = el.tagName === 'A' ? el.getAttribute('href') : null;
    const colspan = el.tagName === 'TD' || el.tagName === 'TH' ? el.getAttribute('colspan') : null;
    const rowspan = el.tagName === 'TD' || el.tagName === 'TH' ? el.getAttribute('rowspan') : null;
    for (const attr of [...el.attributes]) el.removeAttribute(attr.name);

    if (el.tagName === 'A' && hrefRaw && !hrefRaw.trim().startsWith('#')) {
      try {
        const parsed = new URL(hrefRaw, baseUrl);
        if (parsed.protocol === 'https:' && !parsed.username && !parsed.password) {
          el.setAttribute('href', parsed.href);
          el.setAttribute('target', '_blank');
          el.setAttribute('rel', 'noopener noreferrer');
        }
      } catch {
        // Invalid external link: strip href safely.
      }
    }
    if (colspan && /^\d{1,2}$/.test(colspan)) el.setAttribute('colspan', colspan);
    if (rowspan && /^\d{1,2}$/.test(rowspan)) el.setAttribute('rowspan', rowspan);
  }

  const walker = document.createTreeWalker(template.content, NodeFilter.SHOW_TEXT | NodeFilter.SHOW_ELEMENT);
  const runs: Array<Array<{ node: Text; start: number }>> = [];
  let run: typeof runs[number] = [];
  let block: Element | null | undefined;
  let size = 0;
  for (let current = walker.nextNode(); current; current = walker.nextNode()) {
    if (current instanceof Element) {
      if (current.matches('br, hr, a, code, pre, td, th')) {
        if (run.length) runs.push(run);
        run = [];
        size = 0;
      }
      continue;
    }
    const node = current as Text;
    if (node.parentElement?.closest('a, code, pre, .explore-math')) continue;
    const owner = node.parentElement?.closest('p, li, blockquote, div, figcaption, h1, h2, h3, h4, h5, h6, td, th');
    if (block !== owner || size + node.length > 30000) {
      if (run.length) runs.push(run);
      run = [];
      size = 0;
      block = owner;
    }
    run.push({ node, start: size });
    size += node.length;
  }
  if (run.length) runs.push(run);

  for (const nodes of runs) {
    const text = nodes.map(({ node }) => node.data).join('');
    const math = findMathSpans(text);
    const exact = annotate
      ? findSourceSounds(text).map((sound) => {
          const model = modelSounds.find((item) => item.quote === sound.text);
          return model && model.ipa !== sound.ipa ? { ...sound, ipa: model.ipa, inferred: true } : sound;
        })
      : [];
    const inferred: SourceSound[] = modelSounds.flatMap(({ quote, ipa }) => {
      const hits: SourceSound[] = [];
      for (let start = text.indexOf(quote); start >= 0; start = text.indexOf(quote, start + quote.length)) {
        if (!exact.some((sound) => start < sound.start + sound.text.length && start + quote.length > sound.start)) {
          hits.push({ start, text: quote, ipa, inferred: true });
        }
      }
      return hits;
    });
    const sounds = [...exact, ...inferred].filter(
      (sound) => !math.some((span) => sound.start < span.start + span.text.length && sound.start + sound.text.length > span.start),
    );
    const spans = [...math, ...sounds].sort((a, b) => a.start - b.start || b.text.length - a.text.length);
    let cursor = 0;
    const replacements: Array<{ range: Range; replacement: HTMLElement }> = [];
    for (const span of spans) {
      if (span.start < cursor) continue;
      let replacement: HTMLElement;
      if ('tex' in span) {
        replacement = makePendingMathElement(span);
      } else {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'ex-ipa-mark';
        btn.dataset.ipa = span.ipa;
        btn.title = `${span.inferred ? t('explore.content.inferredPrefix') : ''}${t('explore.content.auditionTitle', { ipa: span.ipa })}`;
        if (span.inferred) btn.dataset.inferred = 'true';
        btn.textContent = span.text;
        replacement = btn;
      }
      cursor = span.start + span.text.length;
      const first = nodes.filter((n) => n.start <= span.start).at(-1);
      const last = nodes.filter((n) => n.start < cursor).at(-1);
      if (!first || !last) continue;
      const range = document.createRange();
      range.setStart(first.node, span.start - first.start);
      range.setEnd(last.node, cursor - last.start);
      replacements.push({ range, replacement });
    }
    for (const { range, replacement } of replacements.reverse()) {
      range.deleteContents();
      range.insertNode(replacement);
    }
  }

  return template.innerHTML;
}

export interface ReaderSlotHighlight {
  slotA?: string;
  slotB?: string;
  pageNumber?: number;
  searchQuery?: string;
  filterNonMatchingBlocks?: boolean;
}

function highlightSearchInContainer(container: Element, queryLower: string, queryLen: number): void {
  const walker = document.createTreeWalker(container, NodeFilter.SHOW_TEXT);
  const nodes: Text[] = [];
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    const parent = (node as Text).parentElement;
    if (parent?.closest('script, style, .explore-math, mark')) continue;
    if ((node as Text).data.toLowerCase().includes(queryLower)) {
      nodes.push(node as Text);
    }
  }
  for (const textNode of nodes) {
    const raw = textNode.data;
    const lower = raw.toLowerCase();
    const frag = document.createDocumentFragment();
    let cursor = 0;
    while (cursor <= lower.length - queryLen) {
      const idx = lower.indexOf(queryLower, cursor);
      if (idx < 0) break;
      if (idx > cursor) frag.append(raw.slice(cursor, idx));
      const mark = document.createElement('mark');
      mark.className = 'ex-search-hit';
      mark.textContent = raw.slice(idx, idx + queryLen);
      frag.append(mark);
      cursor = idx + queryLen;
    }
    if (cursor < raw.length) frag.append(raw.slice(cursor));
    textNode.replaceWith(frag);
  }
}

/**
 * Apply user-created bare-IPA marks, current A/B slot badges, and in-document search filtering onto sanitized HTML.
 */
export function renderReaderMarks(
  html: string,
  customMarks: readonly CustomIpaMark[],
  slots?: ReaderSlotHighlight,
): string {
  const hasSlots = Boolean(slots?.slotA || slots?.slotB);
  const searchQuery = slots?.searchQuery?.trim() ?? '';
  const visibleMarks = customMarks.filter(
    (m) => m.pageNumber === undefined || slots?.pageNumber === undefined || m.pageNumber === slots.pageNumber,
  );
  if (!visibleMarks.length && !hasSlots && !searchQuery) return html;
  const root = document.createElement('div');
  root.innerHTML = html;

  for (const mark of visibleMarks) {
    if (!mark.text || !mark.ipa) continue;
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    let seen = 0;
    let applied = false;
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      const textNode = node as Text;
      if (textNode.parentElement?.closest('button[data-ipa], a, code, pre, .explore-math')) continue;
      const hay = textNode.data;
      let searchFrom = 0;
      while (searchFrom <= hay.length - mark.text.length) {
        const idx = hay.indexOf(mark.text, searchFrom);
        if (idx < 0) break;
        if (seen === mark.occurrence) {
          const range = document.createRange();
          range.setStart(textNode, idx);
          range.setEnd(textNode, idx + mark.text.length);
          const btn = document.createElement('button');
          btn.type = 'button';
          btn.className = 'ex-ipa-mark is-custom';
          btn.dataset.ipa = mark.ipa;
          btn.dataset.markId = mark.id;
          btn.title = t('explore.content.customMarkTitle', { ipa: mark.ipa });
          btn.textContent = mark.text;
          range.deleteContents();
          range.insertNode(btn);
          applied = true;
          break;
        }
        seen++;
        searchFrom = idx + mark.text.length;
      }
      if (applied) break;
    }
  }

  if (hasSlots) {
    const comparing = Boolean(slots?.slotA || slots?.slotB);
    for (const btn of root.querySelectorAll<HTMLButtonElement>('button[data-ipa]')) {
      const ipa = btn.dataset.ipa ?? '';
      const isA = Boolean(slots?.slotA && ipa === slots.slotA);
      const isB = Boolean(slots?.slotB && ipa === slots.slotB);
      if (comparing) {
        if (isA && isB) {
          btn.dataset.slot = 'AB';
          btn.title = t('explore.content.slotABTitle', { ipa });
        } else if (isA) {
          btn.dataset.slot = 'A';
          btn.title = t('explore.content.slotATitle', { ipa });
        } else if (isB) {
          btn.dataset.slot = 'B';
          btn.title = t('explore.content.slotBTitle', { ipa });
        }
      } else if (isA) {
        btn.dataset.active = 'true';
      }
    }
  }

  if (searchQuery) {
    const qLower = searchQuery.toLowerCase();
    if (slots?.filterNonMatchingBlocks) {
      let blocks = Array.from(root.children);
      if (blocks.length === 1 && blocks[0].children.length > 0 && /^(?:ARTICLE|SECTION|DIV|MAIN)$/iu.test(blocks[0].tagName)) {
        blocks = Array.from(blocks[0].children);
      }
      if (blocks.length > 0) {
        let matchedCount = 0;
        for (const block of blocks) {
          if ((block.textContent ?? '').toLowerCase().includes(qLower)) {
            matchedCount++;
            highlightSearchInContainer(block, qLower, searchQuery.length);
          } else {
            block.setAttribute('data-search-hidden', 'true');
          }
        }
        if (matchedCount === 0) {
          const emptyNote = document.createElement('p');
          emptyNote.className = 'muted';
          emptyNote.dataset.searchEmpty = 'true';
          emptyNote.textContent = t('explore.content.inDocSearchEmpty', { query: searchQuery });
          root.append(emptyNote);
        }
      } else {
        highlightSearchInContainer(root, qLower, searchQuery.length);
      }
    } else {
      highlightSearchInContainer(root, qLower, searchQuery.length);
    }
  }

  return root.innerHTML;
}

export function buildSingleCellIpaHtml(rawText: string, forceBareIpaColumn: boolean): string {
  const trimmed = rawText.trim();
  if (!trimmed) return '';
  if (forceBareIpaColumn && isDirectMarkIpa(trimmed)) {
    const clean = stripBracketsAndNormalizeIpa(trimmed);
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'ex-ipa-mark is-column-ipa';
    btn.dataset.ipa = clean;
    btn.title = t('explore.content.ipaColTitle', { ipa: clean });
    btn.textContent = trimmed;
    return btn.outerHTML;
  }
  const escaped = trimmed
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
  return sanitizeExploreHtml(escaped, { annotate: true });
}
