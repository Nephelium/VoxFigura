import { renameSync, unlinkSync, writeFileSync } from 'node:fs';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { dirname, join, resolve } from 'node:path';
import type { Plugin, ViteDevServer } from 'vite';
import {
  serializeShowcaseTs,
  validateShowcaseDocument,
  type CuratedShowcaseItem,
} from './curated-showcase-codec';

const RELATIVE_SHOWCASE_PATH = 'src/editions/hackathon/curated-zhihu-showcase.ts';
const MAX_BODY_BYTES = 2 * 1024 * 1024;

function isLoopbackHost(hostHeader: string | undefined): boolean {
  if (!hostHeader) return false;
  const host = hostHeader.trim().toLowerCase();
  return (
    host === '127.0.0.1' ||
    host.startsWith('127.0.0.1:') ||
    host === 'localhost' ||
    host.startsWith('localhost:') ||
    host === '[::1]' ||
    host.startsWith('[::1]:')
  );
}

function isAllowedOrigin(originHeader: string | undefined): boolean {
  if (!originHeader) return true;
  try {
    const parsed = new URL(originHeader);
    return (
      (parsed.protocol === 'http:' || parsed.protocol === 'https:') &&
      (parsed.hostname === '127.0.0.1' || parsed.hostname === 'localhost' || parsed.hostname === '::1')
    );
  } catch {
    return false;
  }
}

function sendJson(res: ServerResponse, statusCode: number, payload: unknown): void {
  const body = JSON.stringify(payload);
  res.statusCode = statusCode;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  res.end(body);
}

function readJsonBody(req: IncomingMessage): Promise<unknown> {
  return new Promise((resolvePromise, rejectPromise) => {
    const chunks: Buffer[] = [];
    let total = 0;
    req.on('data', (chunk: Buffer) => {
      total += chunk.length;
      if (total > MAX_BODY_BYTES) {
        rejectPromise(new Error('BODY_TOO_LARGE'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      try {
        const text = Buffer.concat(chunks).toString('utf8');
        resolvePromise(text ? JSON.parse(text) : {});
      } catch {
        rejectPromise(new Error('INVALID_JSON'));
      }
    });
    req.on('error', rejectPromise);
  });
}

function buildEditorHtml(base: string): string {
  const prefix = base.endsWith('/') ? base : `${base}/`;
  return `<!DOCTYPE html>
<html lang="zh-CN" data-theme="light" data-style="neumorphism" data-bg="aurora">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <link rel="icon" type="image/png" href="${prefix}app-icon.png" />
  <title>VoxFigura · 内置严式 IPA 示例编辑器</title>
  <style>
    @font-face {
      font-family: "PTBIPAPlus";
      src: url("${prefix}fonts/PTBIPAPlus-Regular.ttf") format("truetype");
      font-weight: 400;
      font-style: normal;
      font-display: swap;
    }
    @font-face {
      font-family: "Doulos SIL";
      src: url("${prefix}fonts/DoulosSIL-Regular.ttf") format("truetype");
      font-weight: 400;
      font-style: normal;
      font-display: swap;
    }
    @font-face {
      font-family: "JetBrains Mono";
      src: url("${prefix}fonts/JetBrainsMono-Regular.woff2") format("woff2");
      font-weight: 400 700;
      font-style: normal;
      font-display: swap;
    }
  </style>
</head>
<body>
  <div id="showcase-editor-app"></div>
  <script type="module" src="${prefix}src/editions/hackathon/showcase-editor/main.ts"></script>
</body>
</html>`;
}

function invalidateShowcaseModules(server: ViteDevServer, absoluteFilePath: string): void {
  const candidates = new Set([absoluteFilePath, absoluteFilePath.replace(/\\/g, '/')]);
  for (const candidate of candidates) {
    const mods = server.moduleGraph.getModulesByFile(candidate);
    if (!mods) continue;
    for (const mod of mods) {
      server.moduleGraph.invalidateModule(mod);
    }
  }
}

async function loadCurrentShowcase(
  server: ViteDevServer,
  absoluteFilePath: string,
): Promise<{ demoId: string; items: CuratedShowcaseItem[] }> {
  invalidateShowcaseModules(server, absoluteFilePath);
  const mod = (await server.ssrLoadModule(`/${RELATIVE_SHOWCASE_PATH}`)) as {
    CURATED_NARROW_IPA_DEMO_ID?: unknown;
    CURATED_ZHIHU_SHOWCASE?: unknown;
  };
  const items = Array.isArray(mod.CURATED_ZHIHU_SHOWCASE)
    ? (mod.CURATED_ZHIHU_SHOWCASE as CuratedShowcaseItem[])
    : [];
  const demoId =
    typeof mod.CURATED_NARROW_IPA_DEMO_ID === 'string'
      ? mod.CURATED_NARROW_IPA_DEMO_ID
      : items[0]?.id ?? '';
  return { demoId, items };
}

function writeFileAtomically(targetPath: string, content: string): void {
  const tempPath = join(
    dirname(targetPath),
    `.curated-zhihu-showcase.tmp.${process.pid}.${Date.now()}.ts`,
  );
  try {
    writeFileSync(tempPath, content, 'utf8');
    renameSync(tempPath, targetPath);
  } catch (error) {
    try {
      unlinkSync(tempPath);
    } catch {
      // ignore cleanup failure
    }
    throw error;
  }
}

export function showcaseEditorPlugin(root: string, base: string): Plugin {
  const normalizedBase = base.endsWith('/') ? base : `${base}/`;
  const targetFile = resolve(root, RELATIVE_SHOWCASE_PATH);
  const editorPaths = new Set([
    '/showcase-editor',
    '/showcase-editor/',
    '/showcase-editor.html',
    `${normalizedBase}showcase-editor`,
    `${normalizedBase}showcase-editor/`,
    `${normalizedBase}showcase-editor.html`,
  ]);
  const apiPaths = new Set([
    '/api/dev/curated-showcase',
    `${normalizedBase}api/dev/curated-showcase`,
  ]);

  return {
    name: 'curated-showcase-dev-editor',
    apply: 'serve',
    configureServer(server) {
      server.middlewares.use(async (req, res, next) => {
        const rawUrl = req.url ?? '';
        const cleanUrl = rawUrl.split('?')[0];

        if (editorPaths.has(cleanUrl) && (req.method === 'GET' || req.method === 'HEAD')) {
          try {
            const html = await server.transformIndexHtml(rawUrl, buildEditorHtml(normalizedBase));
            res.statusCode = 200;
            res.setHeader('Content-Type', 'text/html; charset=utf-8');
            res.setHeader('Cache-Control', 'no-store');
            if (req.method === 'HEAD') {
              res.end();
              return;
            }
            res.end(html);
          } catch (error) {
            next(error as Error);
          }
          return;
        }

        if (!apiPaths.has(cleanUrl)) {
          next();
          return;
        }

        if (!isLoopbackHost(req.headers.host) || !isAllowedOrigin(req.headers.origin)) {
          sendJson(res, 403, { ok: false, error: '仅允许本机回环地址访问示例编辑接口。' });
          return;
        }

        if (req.method === 'GET') {
          try {
            const { demoId, items } = await loadCurrentShowcase(server, targetFile);
            sendJson(res, 200, {
              ok: true,
              filePath: RELATIVE_SHOWCASE_PATH,
              demoId,
              items,
            });
          } catch (error) {
            sendJson(res, 500, {
              ok: false,
              error: `读取内置示例失败：${error instanceof Error ? error.message : String(error)}`,
            });
          }
          return;
        }

        if (req.method === 'PUT') {
          try {
            const payload = await readJsonBody(req);
            const validation = validateShowcaseDocument(payload);
            if (!validation.ok) {
              sendJson(res, 400, { ok: false, error: validation.error });
              return;
            }
            const generated = serializeShowcaseTs(validation.data);
            writeFileAtomically(targetFile, generated);
            invalidateShowcaseModules(server, targetFile);

            sendJson(res, 200, {
              ok: true,
              filePath: RELATIVE_SHOWCASE_PATH,
              demoId: validation.data.demoId,
              count: validation.data.items.length,
              savedAt: new Date().toISOString(),
            });
          } catch (error) {
            const code = error instanceof Error ? error.message : '';
            if (code === 'BODY_TOO_LARGE') {
              sendJson(res, 413, { ok: false, error: '保存内容过大（超过 2 MiB 上限）。' });
              return;
            }
            if (code === 'INVALID_JSON') {
              sendJson(res, 400, { ok: false, error: '请求体不是合法的 JSON 格式。' });
              return;
            }
            sendJson(res, 500, {
              ok: false,
              error: `写入源码失败：${error instanceof Error ? error.message : String(error)}`,
            });
          }
          return;
        }

        res.statusCode = 405;
        res.setHeader('Allow', 'GET, PUT');
        sendJson(res, 405, { ok: false, error: '仅支持 GET 与 PUT 请求。' });
      });
    },
  };
}
