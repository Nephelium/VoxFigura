import { publicAssetUrl } from '@/utils/asset-url';
import {
  asPlainText,
  sanitizeExploreHtml,
  type ExploreDocument,
} from './explore-content';
import { parsePlainOrHtmlDocument } from './document-importers';

export type ExploreSearchSource =
  | 'local'
  | 'zh.wiktionary.org'
  | 'en.wiktionary.org'
  | 'zh.wikipedia.org'
  | 'en.wikipedia.org'
  | 'url';

export interface ExploreSearchHit {
  id: string;
  title: string;
  snippet: string;
  ipaHint?: string;
  kind: 'showcase' | 'ipa-entry' | 'wiki';
  host?: string;
  pageTitle?: string;
  docId?: string;
  url?: string;
  recommended?: boolean;
}

export interface MediaWikiSearchRow {
  pageid?: number;
  title?: string;
  snippet?: string;
}

interface CatalogEntryLite {
  id: string;
  symbol: string;
  nameZh: string;
  nameEn: string;
  descriptionZh: string;
  section: string;
}

let catalogCache: CatalogEntryLite[] | null = null;
let catalogLoading: Promise<CatalogEntryLite[]> | null = null;

async function loadIpaCatalogLite(): Promise<CatalogEntryLite[]> {
  if (catalogCache) return catalogCache;
  if (catalogLoading) return catalogLoading;
  catalogLoading = (async () => {
    try {
      const resp = await fetch(publicAssetUrl('/data/ipa-plus-catalog.json'), {
        signal: AbortSignal.timeout(5000),
      });
      if (!resp.ok) return [];
      const data = (await resp.json()) as {
        entries?: Array<{
          id?: string;
          display?: string;
          insertText?: string;
          nameZh?: string;
          nameEn?: string;
          descriptionZh?: string;
          section?: string;
        }>;
      };
      const mapped = (data.entries ?? [])
        .map((e) => ({
          id: e.id ?? '',
          symbol: e.insertText || e.display || '',
          nameZh: e.nameZh ?? '',
          nameEn: e.nameEn ?? '',
          descriptionZh: e.descriptionZh ?? '',
          section: e.section ?? '',
        }))
        .filter((e) => e.symbol);
      catalogCache = mapped;
      return mapped;
    } catch {
      return [];
    } finally {
      catalogLoading = null;
    }
  })();
  return catalogLoading;
}

function isPrivateIpv4Literal(host: string): boolean {
  const m = host.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  if (!m) return false;
  const octets = m.slice(1).map((v) => Number.parseInt(v, 10));
  if (octets.some((o) => o < 0 || o > 255)) return true;
  const [a, b] = octets;
  return (
    a === 0 ||
    a === 10 ||
    a === 127 ||
    (a === 169 && b === 254) ||
    (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && b === 168) ||
    (a === 100 && b >= 64 && b <= 127) ||
    a >= 224
  );
}

export function validatePublicHttpsUrl(raw: string): { ok: true; url: URL } | { ok: false; error: string } {
  const trimmed = raw.trim();
  if (!trimmed || /[\s\u0000-\u001f\u007f]/u.test(trimmed)) {
    return { ok: false, error: '请输入有效的公开 https:// 网页链接（不能包含空白或控制字符）。' };
  }
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return { ok: false, error: '链接格式无效，请输入完整的 https:// 网址。' };
  }
  if (parsed.protocol !== 'https:' || parsed.username || parsed.password || parsed.port) {
    return { ok: false, error: '仅支持无凭据、无非标端口的公开 HTTPS 链接。' };
  }
  const host = parsed.hostname.replace(/\.+$/, '').toLowerCase();
  if (
    !host ||
    host === 'localhost' ||
    host.endsWith('.localhost') ||
    host.endsWith('.local') ||
    host.endsWith('.internal') ||
    host.startsWith('[') ||
    isPrivateIpv4Literal(host)
  ) {
    return { ok: false, error: '出于安全边界限制，禁止请求本机或内网保留地址。' };
  }
  return { ok: true, url: parsed };
}

export async function openExternalUrlSafe(rawUrl: string): Promise<{ ok: boolean; error?: string }> {
  const check = validatePublicHttpsUrl(rawUrl);
  if (!check.ok) return { ok: false, error: check.error };
  const href = check.url.href;
  const invoke = typeof window !== 'undefined' ? window.__TAURI_INTERNALS__?.invoke : undefined;
  if (typeof invoke === 'function') {
    try {
      await invoke('open_external_url', { url: href });
      return { ok: true };
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : '无法调用系统浏览器打开链接。' };
    }
  }
  window.open(href, '_blank', 'noopener,noreferrer');
  return { ok: true };
}

export async function searchLocalPhonetics(
  query: string,
  curatedDocs: readonly ExploreDocument[],
): Promise<ExploreSearchHit[]> {
  const q = query.trim().toLowerCase();
  const hits: ExploreSearchHit[] = [];

  for (const doc of curatedDocs) {
    if (!q || doc.title.toLowerCase().includes(q) || doc.plainText.toLowerCase().includes(q)) {
      hits.push({
        id: `local-doc:${doc.id}`,
        title: doc.title,
        snippet: doc.plainText.slice(0, 140).replace(/\s+/g, ' '),
        kind: 'showcase',
        docId: doc.id,
      });
    }
  }

  const catalog = await loadIpaCatalogLite();
  if (catalog.length > 0) {
    const matched = catalog
      .filter((entry) => {
        if (!q) return entry.section === 'vowels' || entry.section === 'pulmonic';
        return (
          entry.symbol.toLowerCase().includes(q) ||
          entry.nameZh.toLowerCase().includes(q) ||
          entry.nameEn.toLowerCase().includes(q) ||
          entry.descriptionZh.toLowerCase().includes(q)
        );
      })
      .slice(0, 24);
    for (const entry of matched) {
      hits.push({
        id: `catalog:${entry.id}`,
        title: `[${entry.symbol}] ${entry.nameZh}`,
        snippet: `${entry.nameEn} · ${entry.descriptionZh.slice(0, 110)}`,
        ipaHint: entry.symbol,
        kind: 'ipa-entry',
      });
    }
  }

  return hits;
}

const WIKI_HOSTS = new Set([
  'zh.wiktionary.org',
  'en.wiktionary.org',
  'zh.wikipedia.org',
  'en.wikipedia.org',
]);

function scoreMediaWikiTitle(title: string, q: string, qLower: string): number {
  if (!q) return 6;
  if (title === qLower && title === q) return 0;
  if (title === qLower) return 1;
  if (title === q) return 2;
  const titleLower = title.toLowerCase();
  if (titleLower === qLower) return 3;
  if (!title.includes(' ') && titleLower.startsWith(qLower)) return 4;
  if (titleLower.startsWith(qLower)) return 5;
  return 6;
}

export function rankMediaWikiHits(
  rows: readonly MediaWikiSearchRow[],
  query: string,
  host: string,
): ExploreSearchHit[] {
  const q = query.trim();
  const qLower = q.toLowerCase();
  const ranked = rows
    .filter((r): r is MediaWikiSearchRow & { title: string } => typeof r.title === 'string' && r.title.trim().length > 0)
    .map((r, idx) => ({
      idx,
      score: scoreMediaWikiTitle(r.title, q, qLower),
      hit: {
        id: `wiki:${host}:${r.pageid ?? r.title}`,
        title: r.title,
        snippet: asPlainText(r.snippet ?? ''),
        kind: 'wiki' as const,
        host,
        pageTitle: r.title,
        url: `https://${host}/wiki/${encodeURIComponent(r.title.replace(/ /g, '_'))}`,
      } satisfies ExploreSearchHit,
    }))
    .sort((a, b) => a.score - b.score || a.idx - b.idx);

  const hits: ExploreSearchHit[] = ranked.map((item) => item.hit);
  if (ranked.length > 0 && ranked[0].score <= 3) {
    hits[0] = { ...hits[0], recommended: true };
  }
  return hits;
}

export async function searchMediaWiki(
  query: string,
  host: string,
  signal?: AbortSignal,
): Promise<{ hits: ExploreSearchHit[]; warning?: string }> {
  const q = query.trim();
  if (!q) return { hits: [] };
  if (!WIKI_HOSTS.has(host)) return { hits: [], warning: '不支持的维基站点。' };

  const apiUrl = `https://${host}/w/api.php?action=query&list=search&srsearch=${encodeURIComponent(q)}&srlimit=10&format=json&origin=*`;
  const timeout = AbortSignal.timeout(6500);
  const mergedSignal = signal ? AbortSignal.any([signal, timeout]) : timeout;

  try {
    const resp = await fetch(apiUrl, { mode: 'cors', credentials: 'omit', signal: mergedSignal });
    if (!resp.ok) {
      return {
        hits: [],
        warning: `维基接口返回 HTTP ${resp.status}。可改用「本地词典与示例」或直接拖入 PDF / Word / Excel 文档。`,
      };
    }
    const json = (await resp.json()) as {
      query?: { search?: MediaWikiSearchRow[] };
    };
    const rows = json.query?.search ?? [];
    const hits = rankMediaWikiHits(rows, q, host);
    return {
      hits,
      warning: hits.length === 0 ? `在 ${host} 未检索到「${q}」相关条目。` : undefined,
    };
  } catch (err) {
    if (signal?.aborted) throw err;
    return {
      hits: [],
      warning: `当前网络环境无法直连 ${host}（CORS / 跨境超时）。可直接切换「本地词典与示例」，或导入 PDF / Word / Excel、复制网页正文按 Ctrl+V 粘贴到阅读区。`,
    };
  }
}

export async function fetchMediaWikiDocument(
  host: string,
  pageTitle: string,
  signal?: AbortSignal,
): Promise<ExploreDocument> {
  if (!WIKI_HOSTS.has(host)) {
    throw new Error('不受支持的维基站点。');
  }
  const apiUrl = `https://${host}/w/api.php?action=parse&page=${encodeURIComponent(pageTitle)}&prop=text|displaytitle&disableeditsection=1&redirects=1&format=json&origin=*`;
  const timeout = AbortSignal.timeout(7500);
  const mergedSignal = signal ? AbortSignal.any([signal, timeout]) : timeout;

  const resp = await fetch(apiUrl, { mode: 'cors', credentials: 'omit', signal: mergedSignal });
  if (!resp.ok) {
    throw new Error(`读取维基页面失败 (HTTP ${resp.status})`);
  }
  const payload = (await resp.json()) as {
    error?: { info?: string };
    parse?: { title?: string; displaytitle?: string; text?: { '*'?: string } };
  };
  if (payload.error?.info) {
    throw new Error(`维基接口提示：${payload.error.info}`);
  }
  const rawHtml = payload.parse?.text?.['*'];
  if (!rawHtml) {
    throw new Error('该词条正文为空或暂未返回可读 HTML。');
  }
  const resolvedTitle = asPlainText(payload.parse?.displaytitle || payload.parse?.title || pageTitle) || pageTitle;
  const canonicalTitle = payload.parse?.title || pageTitle;
  const canonicalUrl = `https://${host}/wiki/${encodeURIComponent(canonicalTitle.replace(/ /g, '_'))}`;
  const doc = parsePlainOrHtmlDocument(rawHtml, {
    title: resolvedTitle,
    source: 'wiki',
    sourceLabel: host.includes('wiktionary') ? '维基词典' : '维基百科',
    url: canonicalUrl,
    isHtml: true,
    stripWikiClutter: true,
  });
  doc.id = `wiki:${host}:${canonicalTitle}`;
  doc.subtitle = `来自 ${host} · 文内 [IPA] 与 /IPA/ 已转为可试听按钮`;
  return doc;
}

export type PublicUrlFetchResult =
  | { ok: true; doc: ExploreDocument }
  | { ok: false; url: string; blockedByCors: boolean; message: string };

declare const __APP_STATIC_WEB__: boolean;

async function fetchViaLocalProxy(
  rawUrl: string,
  signal?: AbortSignal,
): Promise<PublicUrlFetchResult | null> {
  if (typeof __APP_STATIC_WEB__ !== 'undefined' && __APP_STATIC_WEB__) {
    return null;
  }
  const timeout = AbortSignal.timeout(9500);
  const mergedSignal = signal ? AbortSignal.any([signal, timeout]) : timeout;
  try {
    const resp = await fetch(publicAssetUrl('/api/explore/fetch-url'), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ url: rawUrl }),
      signal: mergedSignal,
    });
    if (resp.status === 404 || resp.status === 405) return null;
    const payload = (await resp.json().catch(() => null)) as
      | {
          ok: true;
          url: string;
          host: string;
          title: string;
          isHtml: boolean;
          bodyHtml: string;
        }
      | {
          ok: false;
          url?: string;
          blocked?: boolean;
          message?: string;
        }
      | null;
    if (!payload) return null;
    if (payload.ok) {
      const doc = parsePlainOrHtmlDocument(payload.bodyHtml, {
        title: payload.title || payload.host,
        source: 'url',
        sourceLabel: '公开网页',
        url: payload.url,
        isHtml: payload.isHtml,
      });
      doc.subtitle = `来自 ${payload.host}`;
      return { ok: true, doc };
    }
    return {
      ok: false,
      url: payload.url || rawUrl,
      blockedByCors: payload.blocked !== false,
      message:
        payload.message ||
        '无法直接抓取该网页，请点击下方按钮在系统浏览器打开后复制正文按 Ctrl+V 粘贴。',
    };
  } catch (err) {
    if (signal?.aborted) throw err;
    return null;
  }
}

export async function fetchPublicReadableUrl(
  rawUrl: string,
  signal?: AbortSignal,
): Promise<PublicUrlFetchResult> {
  const checked = validatePublicHttpsUrl(rawUrl);
  if (!checked.ok) {
    return { ok: false, url: rawUrl.trim(), blockedByCors: false, message: checked.error };
  }
  const url = checked.url;
  const host = url.hostname.toLowerCase();

  // Route Wikipedia / Wiktionary article URLs directly through MediaWiki CORS API
  if (WIKI_HOSTS.has(host) && url.pathname.startsWith('/wiki/')) {
    const rawPage = decodeURIComponent(url.pathname.slice('/wiki/'.length)).split('#')[0];
    if (rawPage) {
      try {
        const doc = await fetchMediaWikiDocument(host, rawPage, signal);
        return { ok: true, doc };
      } catch (err) {
        if (signal?.aborted) throw err;
        return {
          ok: false,
          url: url.href,
          blockedByCors: true,
          message: err instanceof Error ? err.message : `未能读取 ${host} 条目。`,
        };
      }
    }
  }

  // Prefer the local backend proxy fetch (no browser CORS block) when running desktop/local engine builds
  const proxyResult = await fetchViaLocalProxy(url.href, signal);
  if (proxyResult) return proxyResult;

  const timeout = AbortSignal.timeout(8000);
  const mergedSignal = signal ? AbortSignal.any([signal, timeout]) : timeout;
  try {
    const resp = await fetch(url.href, { mode: 'cors', credentials: 'omit', signal: mergedSignal });
    if (!resp.ok) {
      const isGate = resp.status === 401 || resp.status === 403 || resp.status === 429;
      return {
        ok: false,
        url: url.href,
        blockedByCors: true,
        message: isGate
          ? `目标网站开启了登录墙或防抓取验证（HTTP ${resp.status}），纯浏览器无法自动代读。点击下方按钮在系统浏览器打开后复制正文并按 Ctrl+V 粘贴到阅读区。`
          : `目标网页返回 HTTP ${resp.status}，无法直接抓取代读。可在系统浏览器中打开后复制正文并按 Ctrl+V 粘贴到阅读区。`,
      };
    }
    const contentType = (resp.headers.get('content-type') ?? '').toLowerCase();
    const buf = new Uint8Array(await resp.arrayBuffer());
    if (buf.byteLength > 5 * 1024 * 1024) {
      return {
        ok: false,
        url: url.href,
        blockedByCors: true,
        message: '网页体积超过 5 MiB 上限，请在系统浏览器打开后复制关键段落按 Ctrl+V 粘贴。',
      };
    }
    const text = new TextDecoder('utf-8').decode(buf);
    const isHtml = contentType.includes('html') || /^\s*<!doctype|^\s*<html/iu.test(text);
    const titleMatch = isHtml ? text.match(/<title\b[^>]*>([\s\S]*?)<\/title>/iu) : null;
    const title = titleMatch ? asPlainText(titleMatch[1]) : url.hostname;
    const bodyMatch = isHtml
      ? text.match(/<article\b[^>]*>([\s\S]*?)<\/article>/iu) ??
        text.match(/<main\b[^>]*>([\s\S]*?)<\/main>/iu) ??
        text.match(/<body\b[^>]*>([\s\S]*?)<\/body>/iu)
      : null;
    const bodyHtml = bodyMatch ? (bodyMatch[1] ?? text) : text;

    const doc = parsePlainOrHtmlDocument(bodyHtml, {
      title: title || url.hostname,
      source: 'url',
      sourceLabel: '公开网页',
      url: url.href,
      isHtml,
    });
    doc.subtitle = `来自 ${url.hostname}`;
    return { ok: true, doc };
  } catch (err) {
    if (signal?.aborted) throw err;
    return {
      ok: false,
      url: url.href,
      blockedByCors: true,
      message: '目标网站未开放浏览器跨域访问（CORS）或网络超时，纯浏览器安全机制禁止直接读取正文。点击下方按钮在系统浏览器打开后，全选复制正文再按 Ctrl+V 粘贴即可立即点听音标。',
    };
  }
}
