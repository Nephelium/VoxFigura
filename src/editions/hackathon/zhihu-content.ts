import { stripExtIpaPauses } from '@vocalcut/g2p';
import { splitIpaToPhonemes } from '@/components/research/research-utils';
import { parseVoqsScopedText } from '@/data/voqs-parser';
import { findMathSpans, makeMathElement, preserveZhihuEquations } from './explore-math';
import { readZhihuAuthorIdentity, type ZhihuAuthorIdentity } from './zhihu-author-identity.mjs';

type ZhihuItem = Record<string, unknown>;
export type ZhihuContentType = 'answer' | 'article' | 'question';
export type ZhihuContentOrigin = 'search' | 'answers' | 'hot' | 'link';

export interface ZhihuHit {
  id: string;
  title: string;
  author: string;
  authorIdentity?: ZhihuAuthorIdentity;
  voteupCount: number | null;
  type: ZhihuContentType;
  origin: ZhihuContentOrigin;
  url: string;
  summary: string;
  fullSummary?: string;
}

export interface ZhihuResult {
  ok: boolean;
  code?: number | string;
  message?: string;
  source?: string;
  keyword?: string;
  items?: ZhihuItem[];
  data?: { Data?: ZhihuItem };
}

export function zhihuContentUrl(value: unknown): URL | null {
  if (typeof value !== 'string' || !value.trim()) return null;
  try {
    const url = new URL(value.trim());
    if (url.protocol !== 'https:' || url.username || url.password || url.port) return null;
    if (url.hostname === 'zhuanlan.zhihu.com' && /^\/p\/\d+\/?$/.test(url.pathname)) return url;
    if (!['zhihu.com', 'www.zhihu.com'].includes(url.hostname)) return null;
    return /^\/(?:question\/\d+(?:\/answer\/\d+)?|answer\/\d+)\/?$/.test(url.pathname) ? url : null;
  } catch {
    return null;
  }
}

export function zhihuContentIdentity(url: URL): { type: ZhihuContentType; id: string } {
  const type = url.hostname === 'zhuanlan.zhihu.com' ? 'article' : url.pathname.includes('/answer/') ? 'answer' : 'question';
  return { type, id: url.pathname.match(/\d+\/?$/u)?.[0].replace('/', '') ?? '' };
}

export function asPlainText(html: string): string {
  if (typeof document === 'undefined') {
    return html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
  }
  const template = document.createElement('template');
  template.innerHTML = html;
  template.content.querySelectorAll('script,style,iframe,template').forEach(node => node.remove());
  preserveZhihuEquations(template.content);
  template.content.querySelectorAll('br').forEach(node => node.replaceWith('\n'));
  template.content.querySelectorAll('p,li,blockquote,h2,h3,div,figure').forEach(node => node.append('\n'));
  return (template.content.textContent ?? '').trim();
}

export function readZhihuHits(payload: ZhihuResult, origin: ZhihuContentOrigin = 'search'): ZhihuHit[] {
  if (!payload.ok) return [];
  const items = payload.items ?? payload.data?.Data?.Items;
  if (!Array.isArray(items)) return [];
  const hits: ZhihuHit[] = [];
  const seen = new Set<string>();
  for (const item of items) {
    if (!item || typeof item !== 'object') continue;
    const url = zhihuContentUrl(item.Url);
    if (!url) continue;
    const { type, id: token } = zhihuContentIdentity(url);
    const declaredType = typeof item.ContentType === 'string' ? item.ContentType.toLowerCase() : '';
    if (declaredType && declaredType !== type) continue;
    const id = type + ':' + token;
    if (seen.has(id)) continue;
    seen.add(id);
    const rawSummary = origin === 'search' ? item.ContentText ?? item.Summary : item.Summary ?? item.ContentText;
    const text = typeof rawSummary === 'string' ? asPlainText(rawSummary) : '';
    const summary = Array.from(text);
    const author = typeof item.AuthorName === 'string' ? asPlainText(item.AuthorName) : undefined;
    const authorIdentity = readZhihuAuthorIdentity(item, author);
    if (authorIdentity.name && type !== 'question') authorIdentity.sourceId = id;
    hits.push({
      id,
      url: url.href,
      type,
      origin,
      title: typeof item.Title === 'string' ? asPlainText(item.Title) : '',
      author: author ?? authorIdentity.name,
      authorIdentity,
      voteupCount: typeof item.VoteUpCount === 'number' && Number.isFinite(item.VoteUpCount) ? item.VoteUpCount : null,
      summary: summary.length > 420 ? summary.slice(0, 420).join('').trimEnd() + '…' : text,
      fullSummary: summary.length > 420 ? text : undefined,
    });
  }
  return hits;
}

export type SourceSound = { start: number; text: string; ipa: string; inferred?: boolean };
export type ModelSound = { quote: string; ipa: string };

const ipaBody = /^[\p{Script=Latin}\p{M}ɐ-ʯʰ-˿꜒-ꜟʘǀǁǂǃβθχᶿᵡ¹²³⁴⁵⁶⁷⁸⁹⁰0-9.·‿↗↘↑↓,|‖()（）\-–⁻→ \t]+$/u;
const markedIpa = /\[([^\[\]\r\n]{1,240})\]|(?<![\w/:])\/\/([^/\r\n]{1,240})\/\/(?![\w/])|(?<![\w/:])\/([^/\r\n]{1,240})\/(?![\w/])/gu;
// Standard IPA uses no Unicode uppercase letters (small capitals like ᴀ/ɪ/ɴ are category Ll);
// rejecting uppercase letters & leading digits filters out GB/T 7714 tags ([J]/[D]/[M]/[A]/[C]),
// acronyms ([PDF]/[F1]/[VOT]), Roman numerals ([I]/[IV]), and indexed notes ([1a]).
const nonIpaAutoToken = /\p{Lu}|^[0-9]/u;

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
    .replace(/([¹²³⁴⁵⁶⁷⁸⁹⁰0-9˥˦˧˨˩꜒-꜖]+)\s*[-–⁻→]\s*([¹²³⁴⁵⁶⁷⁸⁹⁰0-9˥˦˧˨˩꜒-꜖]+)/gu, '$2')
    .replace(/[-–⁻→]+/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function validIpa(ipa: string): boolean {
  if (!ipa || ipa.length > 240) return false;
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
  if (!plain || !ipaBody.test(plain) || nonIpaAutoToken.test(plain)) return false;
  const normalized = normalizeSourceIpa(stripExtIpaPauses(plain));
  if (!normalized) return false;
  const phones = splitIpaToPhonemes(normalized);
  return phones.length > 0 && phones.length <= 80 &&
    phones.every(phone => /^[\p{Script=Latin}ɐ-ʯʘǀǁǂǃβθχ]/u.test(phone));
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
  const outsideTranscriptions = source.split(markedIpa).filter((_, index) => index % 4 === 0);
  for (const item of parsed.slice(0, 32)) {
    if (!item || typeof item.quote !== 'string' || typeof item.ipa !== 'string') continue;
    const quote = item.quote.trim();
    const ipa = item.ipa.trim().replace(/^(?:\[|\/{1,2})|(?:\]|\/{1,2})$/g, '').trim();
    if (!quote || quote.length > 244 || !source.includes(quote) || !validIpa(ipa)) continue;
    // Keep an explicit transcription together even if a model quotes only one of its phones.
    if (!/^(?:\[|\/{1,2})/u.test(quote) && !outsideTranscriptions.some(part => part.includes(quote))) continue;
    if (!unique.has(quote)) unique.set(quote, { quote, ipa });
  }
  return [...unique.values()];
}

// A marked span is one audition target, including any stress, tones and syllable boundaries.
export function findSourceSounds(text: string): SourceSound[] {
  const found: SourceSound[] = [];
  for (const match of text.matchAll(markedIpa)) {
    const ipa = (match[1] ?? match[2] ?? match[3]).trim();
    if (validIpa(ipa)) found.push({ start: match.index, text: match[0], ipa });
  }
  return found;
}

export function sanitizeZhihuHtml(raw: string, annotate: boolean, modelSounds: ModelSound[] = [], plain = false): string {
  const template = document.createElement('template');
  if (plain) template.content.append(raw);
  else template.innerHTML = raw;
  for (const video of template.content.querySelectorAll('video')) {
    const src = video.getAttribute('src') || video.querySelector('source')?.getAttribute('src');
    if (src) video.setAttribute('src', src);
  }
  template.content.querySelectorAll('script,style,iframe,audio,object,embed,form,svg,template').forEach(node => node.remove());
  preserveZhihuEquations(template.content);
  template.content.querySelectorAll('math').forEach(node => node.remove());
  const tags = new Set(['P', 'BR', 'STRONG', 'B', 'I', 'EM', 'UL', 'OL', 'LI', 'BLOCKQUOTE', 'FIGURE', 'FIGCAPTION', 'A', 'IMG', 'VIDEO', 'H2', 'H3', 'SUB', 'SUP', 'CODE']);
  for (const el of template.content.querySelectorAll('*')) {
    if (!tags.has(el.tagName)) {
      el.replaceWith(...el.childNodes);
      continue;
    }
    const path = el.getAttribute(['IMG', 'VIDEO'].includes(el.tagName) ? 'src' : 'href');
    const alt = el.getAttribute('alt') || '';
    for (const attr of [...el.attributes]) el.removeAttribute(attr.name);
    let url: URL | null = null;
    try {
      const parsed = path ? new URL(path, 'https://www.zhihu.com/') : null;
      if (parsed?.protocol === 'https:' && !parsed.username && !parsed.password) url = parsed;
    } catch { /* invalid source URL */ }
    if (el.tagName === 'VIDEO') {
      if (!url || !/(^|\.)(zhihu\.com|zhimg\.com)$/i.test(url.hostname)) { el.remove(); continue; }
      el.replaceChildren();
      el.setAttribute('src', url.href);
      el.setAttribute('controls', '');
      el.setAttribute('preload', 'none');
    } else if (el.tagName === 'IMG') {
      if (!url || !/(^|\.)zhimg\.com$/.test(url.hostname)) { el.replaceWith(alt); continue; }
      el.setAttribute('src', url.href);
      el.setAttribute('alt', alt);
      el.setAttribute('loading', 'lazy');
      el.setAttribute('referrerpolicy', 'no-referrer');
    } else if (el.tagName === 'A' && url) {
      el.setAttribute('href', url.href);
      el.setAttribute('target', '_blank');
      el.setAttribute('rel', 'noopener noreferrer');
    }
  }
  const walker = document.createTreeWalker(template.content, NodeFilter.SHOW_TEXT | NodeFilter.SHOW_ELEMENT);
  const runs: Array<Array<{ node: Text; start: number }>> = [];
  let run: typeof runs[number] = [];
  let block: Element | null | undefined;
  let size = 0;
  for (let current = walker.nextNode(); current; current = walker.nextNode()) {
    if (current instanceof Element) {
      if (current.matches('br, img, a, code')) {
        if (run.length) runs.push(run);
        run = [];
        size = 0;
      }
      continue;
    }
    const node = current as Text;
    if (node.parentElement?.closest('a, code')) continue;
    const owner = node.parentElement?.closest('p, li, blockquote, div, figcaption, h2, h3');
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
    const exact = annotate ? findSourceSounds(text).map(sound => {
        const model = modelSounds.find(item => item.quote === sound.text);
        return model && model.ipa !== sound.ipa ? { ...sound, ipa: model.ipa, inferred: true } : sound;
    }) : [];
    const inferred: SourceSound[] = modelSounds.flatMap(({ quote, ipa }) => {
        const hits: SourceSound[] = [];
        for (let start = text.indexOf(quote); start >= 0; start = text.indexOf(quote, start + quote.length)) {
          if (!exact.some(sound => start < sound.start + sound.text.length && start + quote.length > sound.start)) {
            hits.push({ start, text: quote, ipa, inferred: true });
          }
        }
        return hits;
    });
    const sounds = [...exact, ...inferred].filter(sound => !math.some(span =>
      sound.start < span.start + span.text.length && sound.start + sound.text.length > span.start));
    const spans = [...math, ...sounds].sort((a, b) => a.start - b.start || b.text.length - a.text.length);
    let cursor = 0;
    const replacements = [];
    for (const span of spans) {
      if (span.start < cursor) continue;
      let replacement: HTMLElement | undefined;
      if ('tex' in span) {
        replacement = makeMathElement(span);
      } else {
        const sound = span;
        const button = document.createElement('button');
        button.type = 'button';
        button.className = 'source-sound';
        button.dataset.ipa = sound.ipa;
        button.title = `${sound.inferred ? '读音标注 · ' : ''}试听 [${sound.ipa}]`;
        if (sound.inferred) button.dataset.inferred = 'true';
        button.textContent = sound.text;
        replacement = button;
      }
      if (!replacement) continue;
      cursor = span.start + span.text.length;
      const first = nodes.filter(node => node.start <= span.start).at(-1)!;
      const last = nodes.filter(node => node.start < cursor).at(-1)!;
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
/** Offsets count UTF-16 code units in the rendered reader, as DOM Range does. */
export type ReaderMark = ModelSound & { start: number };

export interface ReaderSlotHighlight {
  slotA?: string;
  slotB?: string;
}

export function renderReaderMarks(html: string, edits: ReaderMark[], slots?: ReaderSlotHighlight): string {
  const hasSlots = Boolean(slots?.slotA || slots?.slotB);
  if (!edits.length && !hasSlots) return html;
  const root = document.createElement('div');
  root.innerHTML = html; // Already sanitized by sanitizeZhihuHtml.
  for (const edit of edits) {
    const end = edit.start + edit.quote.length;
    if (root.textContent.slice(edit.start, end) !== edit.quote) continue;
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    const range = document.createRange();
    let pos = 0;
    let started = false;
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      const next = pos + (node as Text).length;
      if (!started && edit.start < next) {
        range.setStart(node, edit.start - pos);
        started = true;
      }
      if (started && end <= next) {
        range.setEnd(node, end - pos);
        const existing = range.startContainer.parentElement?.closest('button[data-ipa]');
        if (existing && existing.textContent === edit.quote && existing.contains(range.endContainer)) {
          if (edit.ipa) {
            const btn = existing as HTMLElement;
            btn.dataset.ipa = edit.ipa;
            btn.dataset.manual = 'true';
            btn.title = `手动标注 · 试听 [${edit.ipa}]`;
          } else {
            existing.replaceWith(edit.quote);
          }
        } else if (edit.ipa) {
          const button = document.createElement('button');
          button.className = 'source-sound';
          button.type = 'button';
          button.dataset.ipa = edit.ipa;
          button.dataset.manual = 'true';
          button.title = `手动标注 · 试听 [${edit.ipa}]`;
          button.textContent = edit.quote;
          range.deleteContents();
          range.insertNode(button);
        }
        break;
      }
      pos = next;
    }
  }
  if (hasSlots) {
    const comparing = Boolean(slots?.slotB);
    for (const btn of root.querySelectorAll<HTMLButtonElement>('button[data-ipa]')) {
      const ipa = btn.dataset.ipa ?? '';
      const isA = Boolean(slots?.slotA && ipa === slots.slotA);
      const isB = Boolean(slots?.slotB && ipa === slots.slotB);
      if (comparing) {
        if (isA && isB) {
          btn.dataset.slot = 'AB';
          btn.title = `当前音 A / B · 试听 [${ipa}]`;
        } else if (isA) {
          btn.dataset.slot = 'A';
          btn.title = `当前音 A · 试听 [${ipa}]`;
        } else if (isB) {
          btn.dataset.slot = 'B';
          btn.title = `当前音 B · 试听 [${ipa}]`;
        }
      } else if (isA) {
        btn.dataset.active = 'true';
      }
    }
  }
  return root.innerHTML;
}

/**
 * Turns bracketed/slashed IPA expressions and Zhihu content links in chat Markdown
 * into interactive triggers so Liu Kanshan / Zhida answers can drive the vocal tract
 * stage and open Zhihu articles directly in the left reader panel.
 */
export function enhanceChatRichHtml(html: string): string {
  const template = document.createElement('template');
  template.innerHTML = html;

  for (const anchor of [...template.content.querySelectorAll<HTMLAnchorElement>('a[href]')]) {
    const valid = zhihuContentUrl(anchor.getAttribute('href'));
    if (!valid) continue;
    const openBtn = document.createElement('button');
    openBtn.type = 'button';
    openBtn.className = 'chat-open-zhihu';
    openBtn.dataset.zhihuUrl = valid.href;
    openBtn.title = '在左侧知乎阅读区打开此条目';
    openBtn.textContent = '左栏打开';
    anchor.insertAdjacentElement('afterend', openBtn);
  }

  const walker = document.createTreeWalker(template.content, NodeFilter.SHOW_TEXT);
  const textNodes: Text[] = [];
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    const parent = (node as Text).parentElement;
    if (parent?.closest('a, code, pre, button, .katex, .explore-math')) continue;
    textNodes.push(node as Text);
  }

  for (const node of textNodes) {
    const text = node.data;
    const sounds = findSourceSounds(text);
    if (!sounds.length) continue;
    const fragment = document.createDocumentFragment();
    let cursor = 0;
    for (const sound of sounds) {
      if (sound.start < cursor) continue;
      if (sound.start > cursor) fragment.append(text.slice(cursor, sound.start));
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'chat-ipa-chip';
      button.dataset.ipa = sound.ipa;
      button.title = `在声道舞台试听 [${sound.ipa}]`;
      button.textContent = sound.text;
      fragment.append(button);
      cursor = sound.start + sound.text.length;
    }
    if (cursor < text.length) fragment.append(text.slice(cursor));
    node.replaceWith(fragment);
  }

  return template.innerHTML;
}
