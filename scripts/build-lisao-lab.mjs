/**
 * Programmatic Vite builder for the `/voxfigura/lisao/` Custom-Text Multi-Dialect Lab.
 *
 * Compiles `src/lisao-lab/entry.ts` and its ES module Web Workers into
 * `website/lisao/lab/` (`lisao-lab.js` + `assets/*`) using `base: './'`
 * without creating any root Vite config files.
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'vite';

const SCRIPT_DIR = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(SCRIPT_DIR, '..');
const OUT_DIR = path.join(REPO_ROOT, 'website', 'lisao', 'lab');
const PKG_PATH = path.join(REPO_ROOT, 'package.json');
const pkgVersion = JSON.parse(fs.readFileSync(PKG_PATH, 'utf8')).version || '1.0.0';

function collectFiles(dir, prefix = '') {
  const entries = fs.readdirSync(dir, { withFileTypes: true });
  const results = [];
  for (const entry of entries) {
    const abs = path.join(dir, entry.name);
    const rel = prefix ? `${prefix}/${entry.name}` : entry.name;
    if (entry.isDirectory()) {
      results.push(...collectFiles(abs, rel));
    } else if (entry.isFile()) {
      const stat = fs.statSync(abs);
      results.push({ rel, bytes: stat.size });
    }
  }
  return results.sort((a, b) => a.rel.localeCompare(b.rel));
}

function formatBytes(bytes) {
  if (bytes >= 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(2)} MiB`;
  if (bytes >= 1024) return `${(bytes / 1024).toFixed(2)} KiB`;
  return `${bytes} B`;
}

async function main() {
  const t0 = Date.now();
  await build({
    root: REPO_ROOT,
    configFile: false,
    envDir: false,
    publicDir: false,
    base: './',
    cacheDir: path.join(REPO_ROOT, 'node_modules', '.vite-lisao-lab'),
    define: {
      __APP_VERSION__: JSON.stringify(pkgVersion),
      __APP_STATIC_WEB__: 'true',
      __APP_EDITION__: JSON.stringify('public'),
      __APP_PORTABLE__: 'false',
    },
    resolve: {
      alias: {
        '@': path.join(REPO_ROOT, 'src'),
        '@vocalcut/edition': path.join(REPO_ROOT, 'src', 'editions', 'public.ts'),
        '@vocalcut/core': path.join(REPO_ROOT, 'packages', 'core-ts', 'src', 'index.ts'),
        '@vocalcut/g2p': path.join(REPO_ROOT, 'packages', 'g2p-ts', 'src', 'index.ts'),
        '@vocalcut/model-adapters': path.join(REPO_ROOT, 'packages', 'model-adapters', 'src', 'index.ts'),
      },
    },
    worker: {
      format: 'es',
      rollupOptions: {
        output: {
          entryFileNames: 'assets/[name]-[hash].js',
          chunkFileNames: 'assets/[name]-[hash].js',
          assetFileNames: 'assets/[name]-[hash][extname]',
        },
      },
    },
    build: {
      outDir: OUT_DIR,
      emptyOutDir: true,
      target: 'es2022',
      minify: 'esbuild',
      sourcemap: false,
      assetsDir: 'assets',
      cssCodeSplit: false,
      chunkSizeWarningLimit: 2500,
      rollupOptions: {
        input: {
          'lisao-lab': path.join(REPO_ROOT, 'src', 'lisao-lab', 'entry.ts'),
        },
        output: {
          format: 'es',
          entryFileNames: '[name].js',
          chunkFileNames: 'assets/[name]-[hash].js',
          assetFileNames: 'assets/[name]-[hash][extname]',
        },
        preserveEntrySignatures: 'allow-extension',
      },
    },
  });

  const files = collectFiles(OUT_DIR);
  const totalBytes = files.reduce((sum, f) => sum + f.bytes, 0);
  const elapsedSec = ((Date.now() - t0) / 1000).toFixed(2);
  console.log(`\n[build-lisao-lab] Built ${files.length} files (${formatBytes(totalBytes)}) in ${elapsedSec}s -> website/lisao/lab/`);
  for (const f of files) {
    console.log(`  ${f.rel.padEnd(56)} ${formatBytes(f.bytes).padStart(10)}`);
  }
}

main().catch((error) => {
  console.error('[build-lisao-lab] Build failed:', error);
  process.exit(1);
});
