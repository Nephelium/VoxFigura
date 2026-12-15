/**
 * Server-MIME-safe ONNX Runtime Web WASM path resolver for `/voxfigura/lisao/lab/`.
 *
 * Some static web servers (including default Nginx `mime.types` outside `/voxfigura/app/`)
 * serve `.mjs` files as `application/octet-stream` with `X-Content-Type-Options: nosniff`,
 * causing dynamic `import()` of `ort-wasm-simd-threaded.mjs` to fail inside Web Workers.
 * Inlining the small glue script via `?raw` and serving it from a `text/javascript` Blob URL
 * guarantees reliable loading across all origins and subpaths while keeping the 11 MiB `.wasm`
 * binary as a normal cacheable URL asset.
 */

import ortWasm from '../../node_modules/onnxruntime-web/dist/ort-wasm-simd-threaded.wasm?url';
import ortMjsCode from '../../node_modules/onnxruntime-web/dist/ort-wasm-simd-threaded.mjs?raw';

let cachedMjsBlobUrl: string | undefined;

export function getOrtWasmPaths(): { wasm: string; mjs: string } {
  const href = typeof self !== 'undefined' && self.location ? self.location.href : 'http://localhost/';
  if (!cachedMjsBlobUrl) {
    cachedMjsBlobUrl = URL.createObjectURL(
      new Blob([ortMjsCode], { type: 'text/javascript; charset=utf-8' }),
    );
  }
  return {
    wasm: new URL(ortWasm, href).href,
    mjs: cachedMjsBlobUrl,
  };
}
