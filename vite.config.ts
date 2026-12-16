import { existsSync, readFileSync, readdirSync, createReadStream } from 'node:fs';
import { Agent as HttpAgent } from 'node:http';
import { fileURLToPath, URL } from 'node:url';
import { defineConfig, type Plugin } from 'vite';
import { browserModelPack } from './scripts/browser-model-pack';
import { browserVtlRuntime } from './scripts/browser-vtl-runtime';
import { showcaseEditorPlugin } from './scripts/showcase-editor-plugin';
import vue from '@vitejs/plugin-vue';

const localPath = (relativePath: string) => fileURLToPath(new URL(relativePath, import.meta.url));
const pkgVersion: string = JSON.parse(readFileSync(localPath('./package.json'), 'utf8')).version || '0.1.0';

function contestAssets(base: string): Plugin {
  const normalizedBase = base.endsWith('/') ? base : `${base}/`;
  const directory = new URL('./src/editions/hackathon/assets/', import.meta.url);
  const urls = new Map(readdirSync(directory).map(name => ['/assets/kanshan/' + name, new URL(name, directory)]));
  const routeUrls = new Map(readdirSync(directory).map(name => [`${normalizedBase}assets/kanshan/${name}`, new URL(name, directory)]));
  return {
    name: 'contest-assets',
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        const cleanUrl = (req.url ?? '').split('?')[0];
        const asset = routeUrls.get(cleanUrl) ?? urls.get(cleanUrl);
        if (!asset || (req.method !== 'GET' && req.method !== 'HEAD')) return next();
        res.setHeader('Content-Type', asset.pathname.endsWith('.gif') ? 'image/gif' : asset.pathname.endsWith('.jpg') ? 'image/jpeg' : 'application/json');
        if (req.method === 'HEAD') return res.end();
        createReadStream(asset).on('error', next).pipe(res);
      });
    },
    generateBundle() {
      for (const [pathname, source] of urls) {
        this.emitFile({ type: 'asset', fileName: pathname.slice(1), source: readFileSync(source) });
      }
    },
  };
}

function pdfjsCmapsPlugin(base: string): Plugin {
  const normalizedBase = base.endsWith('/') ? base : `${base}/`;
  const directory = new URL('./node_modules/pdfjs-dist/cmaps/', import.meta.url);
  const files = existsSync(directory)
    ? readdirSync(directory).filter((name) => name.endsWith('.bcmap'))
    : [];
  const urls = new Map(files.map((name) => ['/assets/pdfjs-cmaps/' + name, new URL(name, directory)]));
  const routeUrls = new Map(files.map((name) => [`${normalizedBase}assets/pdfjs-cmaps/${name}`, new URL(name, directory)]));
  return {
    name: 'pdfjs-cmaps',
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        const cleanUrl = (req.url ?? '').split('?')[0];
        const asset = routeUrls.get(cleanUrl) ?? urls.get(cleanUrl);
        if (!asset || (req.method !== 'GET' && req.method !== 'HEAD')) return next();
        res.setHeader('Content-Type', 'application/octet-stream');
        if (req.method === 'HEAD') return res.end();
        createReadStream(asset).on('error', next).pipe(res);
      });
    },
    generateBundle() {
      for (const [pathname, source] of urls) {
        this.emitFile({ type: 'asset', fileName: pathname.slice(1), source: readFileSync(source) });
      }
    },
  };
}

function resolveBaseUrl(): string {
  const raw = (process.env.VITE_BASE_URL || '/').trim();
  if (!raw || raw === '/') return '/';
  const withLead = raw.startsWith('/') ? raw : `/${raw}`;
  return withLead.endsWith('/') ? withLead : `${withLead}/`;
}

function rewriteHtmlBase(base: string): Plugin {
  return {
    name: 'rewrite-html-base',
    transformIndexHtml(html) {
      if (base === '/') return html;
      return html
        .replaceAll('"/vocal-tract/vendor/three.module.js"', JSON.stringify(`${base}vocal-tract/vendor/three.module.js`))
        .replaceAll('url("/fonts/', `url("${base}fonts/`)
        .replaceAll('href="/app-icon.png"', `href="${base}app-icon.png"`)
        .replaceAll('src="/app-icon.png"', `src="${base}app-icon.png"`);
    },
  };
}

export default defineConfig(({ mode, isPreview }) => {
  const base = resolveBaseUrl();
  const contestWeb = mode === 'hackathon-web';
  const staticWeb = mode === 'web' || mode === 'web-local' || contestWeb;
  const webHeaders = staticWeb ? {
    'Cross-Origin-Opener-Policy': 'same-origin',
    'Cross-Origin-Embedder-Policy': 'credentialless',
  } : undefined;
  const contest = mode === 'hackathon' || contestWeb;
  const edition = contest
    ? { name: 'hackathon', entry: './src/editions/hackathon/index.ts', devPort: 5174, previewPort: 4174, proxyPort: 3002 }
    : { name: 'public', entry: './src/editions/public.ts', devPort: 5173, previewPort: 4173, proxyPort: 3001 };
  const restrictedEditionPaths = contest ? [] : ['**/editions/hackathon/assets/**'];
  const devProxyAgent = staticWeb ? undefined : new HttpAgent({ keepAlive: true, maxSockets: 64, keepAliveMsecs: 30_000 });
  return {
    base,
    envDir: false,
    define: {
      __APP_VERSION__: JSON.stringify(pkgVersion),
      __APP_STATIC_WEB__: JSON.stringify(staticWeb),
      __APP_EDITION__: JSON.stringify(edition.name),
      __APP_PORTABLE__: JSON.stringify(process.env.VOCALCUT_PORTABLE === '1'),
    },
    cacheDir: process.env.VITE_CACHE_DIR || (contest ? 'node_modules/.vite-contest' : `node_modules/.vite-${edition.name}`),
    optimizeDeps: {
      include: [
        'echarts/core',
        'echarts/charts',
        'echarts/components',
        'echarts/renderers',
      ],
    },
    plugins: [vue(), rewriteHtmlBase(base), browserVtlRuntime(localPath('.'), staticWeb), ...(staticWeb && !isPreview ? [browserModelPack(localPath('.'), mode === 'web-local')] : []), ...(contest ? [contestAssets(base)] : []), ...(contest ? [] : [pdfjsCmapsPlugin(base)]), showcaseEditorPlugin(localPath('.'), base)],
    resolve: {
      alias: {
        '@': localPath('./src'),
        '@vocalcut/edition': localPath(edition.entry),
        '@vocalcut/core': localPath('./packages/core-ts/src/index.ts'),
        '@vocalcut/g2p': localPath('./packages/g2p-ts/src/index.ts'),
        '@vocalcut/model-adapters': localPath('./packages/model-adapters/src/index.ts'),
      },
    },
    build: { outDir: contestWeb ? 'dist-hackathon-web' : mode === 'web-local' ? '.cache/web-local' : mode === 'public' ? 'dist-public-engine' : `dist-${edition.name}`, emptyOutDir: true },
    preview: { host: '127.0.0.1', port: edition.previewPort, headers: webHeaders },
    server: {
      host: '127.0.0.1',
      port: edition.devPort,
      headers: webHeaders,
      fs: { deny: ['.env', '.env.*', '*.{crt,pem}', '**/.git/**', '**/.zhihu-author-defaults.local.json', ...restrictedEditionPaths] },
      proxy: staticWeb ? undefined : {
        '/api': { target: process.env.VOCALCUT_PROXY_URL || `http://127.0.0.1:${edition.proxyPort}`, changeOrigin: true, agent: devProxyAgent },
        ...(base !== '/' ? { [`${base}api`]: { target: process.env.VOCALCUT_PROXY_URL || `http://127.0.0.1:${edition.proxyPort}`, changeOrigin: true, agent: devProxyAgent, rewrite: (p: string) => p.slice(base.length - 1) } } : {}),
      },
    },
  };
});
