import dns from 'node:dns/promises';
import http from 'node:http';
import https from 'node:https';
import net from 'node:net';
import { Readable } from 'node:stream';
import zlib from 'node:zlib';

const FETCH_TIMEOUT_MS = 8000;
const MAX_REDIRECTS = 3;
const MAX_PAGE_BYTES = 5 * 1024 * 1024;
const ALLOWED_MIME_PREFIXES = ['text/html', 'application/xhtml+xml', 'text/plain', 'text/markdown'];
const NATIVE_FETCH = globalThis.fetch;

function isForbiddenIpv4(ip) {
  const parts = ip.split('.').map((n) => Number.parseInt(n, 10));
  if (parts.length !== 4 || parts.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) return true;
  const [a, b, c] = parts;
  return (
    a === 0 || // 0.0.0.0/8
    a === 10 || // 10.0.0.0/8
    (a === 100 && b >= 64 && b <= 127) || // 100.64.0.0/10 CGNAT
    a === 127 || // 127.0.0.0/8 loopback
    (a === 169 && b === 254) || // 169.254.0.0/16 link-local
    (a === 172 && b >= 16 && b <= 31) || // 172.16.0.0/12 private
    (a === 192 && b === 0 && c === 0) || // 192.0.0.0/24 IETF protocol assignments
    (a === 192 && b === 0 && c === 2) || // 192.0.2.0/24 TEST-NET-1
    (a === 192 && b === 168) || // 192.168.0.0/16 private
    (a === 198 && (b === 18 || b === 19)) || // 198.18.0.0/15 benchmarking
    (a === 198 && b === 51 && c === 100) || // 198.51.100.0/24 TEST-NET-2
    (a === 203 && b === 0 && c === 113) || // 203.0.113.0/24 TEST-NET-3
    a >= 224 // 224.0.0.0/4 multicast & 240.0.0.0/4 reserved
  );
}

export function parseIpv6Groups(rawIp) {
  if (typeof rawIp !== 'string') return null;
  const ip = rawIp.trim().replace(/^\[|\]$/g, '').split('%')[0].toLowerCase();
  if (!ip) return null;
  const halves = ip.split('::');
  if (halves.length > 2) return null;

  const parseSide = (sideStr, allowIpv4Tail) => {
    if (!sideStr) return [];
    const tokens = sideStr.split(':');
    const out = [];
    for (let i = 0; i < tokens.length; i++) {
      const tok = tokens[i];
      if (!tok) return null;
      if (tok.includes('.')) {
        if (!allowIpv4Tail || i !== tokens.length - 1) return null;
        const octets = tok.split('.');
        if (octets.length !== 4 || octets.some((o) => !/^\d{1,3}$/.test(o))) return null;
        const nums = octets.map((o) => Number.parseInt(o, 10));
        if (nums.some((n) => n < 0 || n > 255)) return null;
        out.push((nums[0] << 8) | nums[1], (nums[2] << 8) | nums[3]);
      } else {
        if (!/^[0-9a-f]{1,4}$/.test(tok)) return null;
        out.push(Number.parseInt(tok, 16));
      }
    }
    return out;
  };

  if (halves.length === 2) {
    const left = parseSide(halves[0], false);
    const right = parseSide(halves[1], true);
    if (!left || !right) return null;
    const missing = 8 - (left.length + right.length);
    if (missing < 1) return null;
    return [...left, ...new Array(missing).fill(0), ...right];
  }
  const all = parseSide(ip, true);
  if (!all || all.length !== 8) return null;
  return all;
}

export function isForbiddenIpAddress(rawIp) {
  if (typeof rawIp !== 'string' || !rawIp.trim()) return true;
  const ip = rawIp.trim().replace(/^\[|\]$/g, '').split('%')[0].toLowerCase();
  const family = net.isIP(ip);
  if (family === 4) return isForbiddenIpv4(ip);
  if (family !== 6) return true;

  const groups = parseIpv6Groups(ip);
  if (!groups) return true;
  const [g0, g1, g2, g3, g4, g5] = groups;

  // ::/96 (covers ::/128 unspecified, ::1/128 loopback, and IPv4-compatible ::a.b.c.d)
  if (g0 === 0 && g1 === 0 && g2 === 0 && g3 === 0 && g4 === 0 && g5 === 0) return true;
  // ::ffff:0:0/96 (IPv4-mapped)
  if (g0 === 0 && g1 === 0 && g2 === 0 && g3 === 0 && g4 === 0 && g5 === 0xffff) return true;
  // ::ffff:0:0:0/96 (SIIT IPv4-translated: 0:0:0:0:ffff:0::/96) & 0000::/8 reserved
  if (g0 === 0 && g1 === 0 && g2 === 0 && g3 === 0 && g4 === 0xffff && g5 === 0) return true;
  if ((g0 & 0xff00) === 0) return true;
  // 64:ff9b::/96 (NAT64) & 64:ff9b:1::/48 (local-use NAT64)
  if (g0 === 0x0064 && g1 === 0xff9b && g2 === 0 && g3 === 0 && g4 === 0 && g5 === 0) return true;
  if (g0 === 0x0064 && g1 === 0xff9b && g2 === 0x0001) return true;
  // 2002::/16 (6to4)
  if (g0 === 0x2002) return true;
  // fc00::/7 (ULA)
  if ((g0 & 0xfe00) === 0xfc00) return true;
  // fe80::/10 (link-local)
  if ((g0 & 0xffc0) === 0xfe80) return true;
  // fec0::/10 (site-local deprecated)
  if ((g0 & 0xffc0) === 0xfec0) return true;
  // ff00::/8 (multicast)
  if ((g0 & 0xff00) === 0xff00) return true;

  return false;
}

export function validatePublicExploreUrl(raw) {
  const trimmed = typeof raw === 'string' ? raw.trim() : '';
  if (!trimmed || /[\s\u0000-\u001f\u007f]/u.test(trimmed)) {
    return { ok: false, error: '请输入有效的公开 https:// 网页链接（不能包含空白或控制字符）。' };
  }
  let parsed;
  try {
    parsed = new URL(trimmed);
  } catch {
    return { ok: false, error: '链接格式无效，请输入完整的 https:// 网址。' };
  }
  if (parsed.protocol !== 'https:' || parsed.username || parsed.password || parsed.port) {
    return { ok: false, error: '仅支持无凭据、无非标端口的公开 HTTPS 链接。' };
  }
  const host = parsed.hostname.replace(/\.+$/, '').replace(/^\[|\]$/g, '').toLowerCase();
  if (!host || host === 'localhost' || host.endsWith('.localhost') || host.endsWith('.local') || host.endsWith('.internal')) {
    return { ok: false, error: '禁止请求本机或内网保留地址。' };
  }
  if (net.isIP(host) && isForbiddenIpAddress(host)) {
    return { ok: false, error: '禁止请求私有或保留 IP 地址。' };
  }
  return { ok: true, url: parsed };
}

export async function verifyPublicHostDns(hostname) {
  const cleanHost = String(hostname || '').replace(/^\[|\]$/g, '').trim();
  const ipFamily = net.isIP(cleanHost);
  if (ipFamily) {
    if (isForbiddenIpAddress(cleanHost)) {
      throw new Error('禁止访问内网或保留 IP 地址');
    }
    return {
      address: cleanHost,
      family: ipFamily,
      records: [{ address: cleanHost, family: ipFamily }],
    };
  }
  let records;
  try {
    records = await dns.lookup(cleanHost, { all: true });
  } catch {
    throw new Error(`无法解析域名 ${cleanHost}`);
  }
  if (!Array.isArray(records) || !records.length || records.some((rec) => isForbiddenIpAddress(rec.address))) {
    throw new Error('目标域名解析到内网或受限地址，已拦截请求');
  }
  return {
    address: records[0].address,
    family: records[0].family || net.isIP(records[0].address),
    records: records.map((rec) => ({
      address: rec.address,
      family: rec.family || net.isIP(rec.address),
    })),
  };
}

function createPinnedLookup(records) {
  return (_hostname, options, callback) => {
    const cb = typeof options === 'function' ? options : callback;
    if (typeof options === 'object' && options?.all) {
      cb(null, records.map((rec) => ({ address: rec.address, family: rec.family })));
      return;
    }
    const first = records[0];
    cb(null, first.address, first.family);
  };
}

function createDecompressedStream(res) {
  const encoding = String(res.headers['content-encoding'] || '').split(',')[0].trim().toLowerCase();
  if (!encoding || encoding === 'identity') return { stream: res, cleanup: () => res.destroy() };
  let decoder = null;
  if (encoding === 'gzip' || encoding === 'x-gzip') decoder = zlib.createGunzip();
  else if (encoding === 'deflate') decoder = zlib.createInflate();
  else if (encoding === 'br') decoder = zlib.createBrotliDecompress();
  if (!decoder) return { stream: res, cleanup: () => res.destroy() };
  res.on('error', (err) => decoder.destroy(err));
  res.pipe(decoder);
  return {
    stream: decoder,
    cleanup: () => {
      decoder.destroy();
      res.destroy();
    },
  };
}

export async function pinnedFetch(urlInput, init = {}, preVerified = null) {
  const urlObj = urlInput instanceof URL ? urlInput : new URL(String(urlInput));
  const verified = preVerified || (await verifyPublicHostDns(urlObj.hostname));

  if (globalThis.fetch !== NATIVE_FETCH) {
    return await globalThis.fetch(urlObj.href, {
      ...init,
      redirect: init.redirect || 'manual',
    });
  }

  const signal = init.signal;
  if (signal?.aborted) {
    throw signal.reason ?? new DOMException('The operation was aborted.', 'AbortError');
  }

  const transport = urlObj.protocol === 'http:' ? http : https;
  const cleanHost = urlObj.hostname.replace(/^\[|\]$/g, '');
  const reqHeaders = { ...(init.headers || {}) };
  if (!Object.keys(reqHeaders).some((k) => k.toLowerCase() === 'accept-encoding')) {
    reqHeaders['Accept-Encoding'] = 'gzip, deflate, br';
  }

  return await new Promise((resolveReq, rejectReq) => {
    let settled = false;
    const req = transport.request(
      urlObj,
      {
        method: init.method || 'GET',
        headers: reqHeaders,
        signal,
        agent: false,
        lookup: createPinnedLookup(verified.records),
        ...(!net.isIP(cleanHost) && urlObj.protocol === 'https:' ? { servername: cleanHost } : {}),
      },
      (res) => {
        if (settled) return;
        settled = true;
        const status = res.statusCode || 502;
        const headers = new Headers();
        for (const [key, val] of Object.entries(res.headers)) {
          if (val === undefined) continue;
          if (Array.isArray(val)) {
            for (const item of val) headers.append(key, item);
          } else {
            headers.set(key, String(val));
          }
        }
        const isRedirect = status >= 300 && status < 400;
        if (isRedirect && init.redirect === 'error') {
          res.resume();
          rejectReq(new TypeError(`Unexpected redirect status ${status}`));
          return;
        }
        const isNullBodyStatus = status === 204 || status === 205 || status === 304 || isRedirect;
        if (isNullBodyStatus || (init.method || 'GET').toUpperCase() === 'HEAD') {
          res.resume();
          resolveReq(new Response(null, { status, headers }));
          return;
        }
        const { stream, cleanup } = createDecompressedStream(res);
        const webStream = Readable.toWeb(stream);
        const wrappedBody = new ReadableStream({
          async start(controller) {
            const reader = webStream.getReader();
            try {
              while (true) {
                const { done, value } = await reader.read();
                if (done) {
                  controller.close();
                  break;
                }
                controller.enqueue(value);
              }
            } catch (err) {
              controller.error(err);
            }
          },
          cancel() {
            cleanup();
          },
        });
        resolveReq(new Response(wrappedBody, { status, headers }));
      },
    );
    req.once('error', (err) => {
      if (settled) return;
      settled = true;
      rejectReq(err);
    });
    if (init.body !== undefined && init.body !== null) {
      req.end(init.body);
    } else {
      req.end();
    }
  });
}

function decodeHtmlBytes(buf, contentType) {
  const lowerCt = contentType.toLowerCase();
  let encoding = 'utf-8';
  const ctMatch = lowerCt.match(/charset\s*=\s*["']?([a-z0-9_-]+)/i);
  if (ctMatch?.[1]) {
    encoding = ctMatch[1].toLowerCase();
  } else {
    const asciiHead = Buffer.from(buf.subarray(0, 2048)).toString('latin1');
    const metaMatch = asciiHead.match(/charset=["']?\s*([a-z0-9_-]+)/i);
    if (metaMatch?.[1]) encoding = metaMatch[1].toLowerCase();
  }
  const normalized = encoding === 'gb2312' || encoding === 'gbk' ? 'gb18030' : encoding;
  try {
    return new TextDecoder(normalized).decode(buf);
  } catch {
    return new TextDecoder('utf-8').decode(buf);
  }
}

function findLongestTagContent(html, tagName) {
  const tagRe = new RegExp(`<(\\/?)${tagName}\\b[^>]*>`, 'giu');
  let depth = 0;
  let contentStart = -1;
  let best = null;
  let match;
  while ((match = tagRe.exec(html)) !== null) {
    const isClosing = match[1] === '/';
    if (!isClosing) {
      if (depth === 0) contentStart = match.index + match[0].length;
      depth += 1;
    } else if (depth > 0) {
      depth -= 1;
      if (depth === 0 && contentStart >= 0) {
        const candidate = html.slice(contentStart, match.index);
        if (best === null || candidate.length > best.length) {
          best = candidate;
        }
        contentStart = -1;
      }
    }
  }
  if (best !== null) return best;
  if (contentStart >= 0) return html.slice(contentStart);
  return null;
}

function extractReadableSegments(text, isHtml, fallbackHost) {
  if (!isHtml) {
    return { title: fallbackHost, bodyHtml: text };
  }
  const titleMatch = text.match(/<title\b[^>]*>([\s\S]*?)<\/title>/iu);
  const title = (titleMatch?.[1] ?? '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim() || fallbackHost;
  const bodyHtml =
    findLongestTagContent(text, 'article') ??
    findLongestTagContent(text, 'main') ??
    findLongestTagContent(text, 'body') ??
    text;
  return { title, bodyHtml };
}

async function readResponseWithLimit(resp, maxBytes) {
  const declared = Number(resp.headers.get('content-length') || 0);
  if (Number.isFinite(declared) && declared > maxBytes) {
    resp.body?.cancel?.().catch(() => {});
    throw new Error('目标网页体积超过 5 MiB 上限');
  }
  if (!resp.body) {
    const ab = new Uint8Array(await resp.arrayBuffer());
    if (ab.byteLength > maxBytes) throw new Error('目标网页体积超过 5 MiB 上限');
    return ab;
  }
  const chunks = [];
  let total = 0;
  for await (const chunk of resp.body) {
    total += chunk.byteLength;
    if (total > maxBytes) {
      resp.body?.cancel?.().catch(() => {});
      throw new Error('目标网页体积超过 5 MiB 上限');
    }
    chunks.push(chunk);
  }
  return Buffer.concat(chunks, total);
}

export async function fetchPublicExplorePage(rawUrl, opts = {}) {
  const initialCheck = validatePublicExploreUrl(rawUrl);
  if (!initialCheck.ok) {
    return { ok: false, status: 400, blocked: false, url: String(rawUrl || ''), message: initialCheck.error };
  }

  let currentUrl = initialCheck.url;
  const signals = [AbortSignal.timeout(FETCH_TIMEOUT_MS)];
  if (opts.signal) signals.push(opts.signal);
  const signal = signals.length === 1 ? signals[0] : AbortSignal.any(signals);

  try {
    let resp = null;
    for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
      const verified = await verifyPublicHostDns(currentUrl.hostname);
      resp = await pinnedFetch(
        currentUrl.href,
        {
          method: 'GET',
          redirect: 'manual',
          credentials: 'omit',
          headers: {
            'User-Agent': 'VoxFigura-PhoneticReader/1.0 (+https://github.com/Nephelium/VoxFigura)',
            Accept: 'text/html,application/xhtml+xml,text/plain,text/markdown;q=0.9,*/*;q=0.5',
            'Accept-Language': 'zh-CN,zh;q=0.9,en;q=0.8',
          },
          signal,
        },
        verified,
      );

      if (resp.status >= 300 && resp.status < 400) {
        resp.body?.cancel?.().catch(() => {});
        const loc = resp.headers.get('location');
        if (!loc) {
          return {
            ok: false,
            status: 502,
            blocked: true,
            url: currentUrl.href,
            message: '目标网页返回无效重定向，可在系统浏览器打开后复制正文。',
          };
        }
        let nextUrl;
        try {
          nextUrl = new URL(loc, currentUrl);
        } catch {
          return {
            ok: false,
            status: 502,
            blocked: true,
            url: currentUrl.href,
            message: '目标网页返回无效重定向，可在系统浏览器打开后复制正文。',
          };
        }
        const hopCheck = validatePublicExploreUrl(nextUrl.href);
        if (!hopCheck.ok) {
          return { ok: false, status: 403, blocked: true, url: currentUrl.href, message: hopCheck.error };
        }
        currentUrl = hopCheck.url;
        continue;
      }
      break;
    }

    if (!resp) {
      return { ok: false, status: 502, blocked: true, url: currentUrl.href, message: '未收到目标网页响应。' };
    }

    if (resp.status >= 300 && resp.status < 400) {
      return {
        ok: false,
        status: 502,
        blocked: true,
        url: currentUrl.href,
        message: '目标网页重定向次数过多或跳向登录验证页，建议在系统浏览器打开后 Ctrl+C/Ctrl+V 粘贴正文。',
      };
    }

    if (!resp.ok) {
      resp.body?.cancel?.().catch(() => {});
      const isGate = resp.status === 401 || resp.status === 403 || resp.status === 429;
      return {
        ok: false,
        status: resp.status,
        blocked: true,
        url: currentUrl.href,
        message: isGate
          ? `目标网站开启了登录墙或防抓取验证（HTTP ${resp.status}），无法后台自动代读。请点击下方「在系统浏览器打开原网页」，登录后复制正文并按 Ctrl+V 粘贴到阅读区即可点听音标。`
          : `目标网页返回 HTTP ${resp.status}，无法直接代读。可点击下方按钮在系统浏览器打开原网页后复制正文粘贴。`,
      };
    }

    const contentType = (resp.headers.get('content-type') || '').toLowerCase();
    const mimeOnly = contentType.split(';')[0].trim();
    if (!mimeOnly || !ALLOWED_MIME_PREFIXES.includes(mimeOnly)) {
      resp.body?.cancel?.().catch(() => {});
      return {
        ok: false,
        status: 415,
        blocked: true,
        url: currentUrl.href,
        message: `该链接返回非文本类型（${mimeOnly || '未知类型'}），建议下载后通过「导入 PDF / Word / Excel / MD」打开。`,
      };
    }

    const bytes = await readResponseWithLimit(resp, MAX_PAGE_BYTES);
    const decoded = decodeHtmlBytes(bytes, contentType);
    const isHtml = mimeOnly.includes('html') || /^\s*<!doctype|^\s*<html/iu.test(decoded);
    const { title, bodyHtml } = extractReadableSegments(decoded, isHtml, currentUrl.hostname);

    return {
      ok: true,
      url: currentUrl.href,
      host: currentUrl.hostname,
      title,
      isHtml,
      bodyHtml,
    };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    const blocked = true;
    return {
      ok: false,
      status: 502,
      blocked,
      url: currentUrl.href,
      message: msg.includes('上限') || msg.includes('拦截')
        ? msg
        : `暂时无法直连读取 ${currentUrl.hostname}（网络超时或连接受限）。点击下方按钮在系统浏览器打开后复制正文并 Ctrl+V 粘贴即可立即点听音标。`,
    };
  }
}
