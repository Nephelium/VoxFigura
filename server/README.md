# VoxFigura Node.js Proxy & Edition Connectors (`server/`)

Lightweight zero-external-dependency HTTP/1.1 proxy, static server (for portable desktop builds), FFmpeg media transcoding worker, and edition-isolated Zhihu API connector built on native Node.js 22+ APIs.

---

## Entry Points & Modules

| File | Edition / Mode | Default Port | Responsibility |
| --- | --- | --- | --- |
| `index.mjs` | Public Dev / Local Engine | `3001` | Starts shared proxy + card encoding without any hackathon routes |
| `hackathon.mjs` | Hackathon Dev | `3002` | Starts shared proxy + `contest-routes.mjs` (Zhihu search/Zhida/OAuth & repo knowledge tools) |
| `portable.mjs` | Windows Portable EXE | `26751` (public) / `26753` (hackathon) | Serves built `dist-*` bundle with HTTP `206` range streaming, spawns bundled Python engine (`ENGINE_PORT=0`, `VOCALCUT_CPU_ONLY=1`), wires `VOCALCUT_ASR_CACHE_DIR` |
| `hosted-zhihu.mjs` | Static Hosted Web (`hackathon-web`) | `26763` | Dedicated public reverse-proxy connector for Zhihu Open Platform APIs (`/voxfigura/app/api/zhihu/*`, `HOSTED_ORIGINS` CORS/Origin guard) |
| `proxy.mjs` | Shared Core | — | Loopback `Host`/Origin/`Sec-Fetch-Site` enforcement, `64 MiB` body cap, BYOK LLM/DeepSeek ASR forwarding (never logging secrets), `/api/app/update-check` HTTPS whitelist, streaming SSE/NDJSON relay |
| `card-encoding.mjs` | Shared | — | Async job queue encoding browser-rendered frames + WAV into MP4 (`libx264`) or palette-optimized GIF via FFmpeg |
| `studio-encoding.mjs` | Shared | — | Stage timeline MP4 export & audio transcoding (`WAV` → `FLAC` / `MP3` / `M4A`) via FFmpeg |
| `portable-cache.mjs` | Portable Only | — | Allowlisted cache discovery & cleanup under `%LOCALAPPDATA%/VoxFigura` (`/api/portable/cache*`, HTTP `404` when not portable) respecting active `.lock` guards |
| `contest-routes.mjs`, `zhihu-cli.mjs`, `repo-knowledge.mjs`, `zhihu-author-defaults.mjs` | Hackathon Only | — | Zhihu signature/CLI adapter, curated author defaults, and strict read-only repository Q&A lookup for Liu Kanshan |

---

## Security & Isolation Guarantees

1. **Edition Boundary Enforcement**: `index.mjs` and the `public` portable target never load `contest-routes.mjs`, `hosted-zhihu.mjs`, `zhihu-cli.mjs`, or `repo-knowledge.mjs` (enforced by `scripts/check-edition.mjs` and `scripts/portable/verify.py`).
2. **Credential Isolation**: `ZHIHU_ACCESS_SECRET`, user BYOK headers (`X-LLM-BYOK-Key`, `X-Zhihu-BYOK-Secret`), and `X-VoxFigura-Engine-Token` are stripped from logs, error messages, and cross-origin forwards.
3. **CSRF & Content-Type Hardening**: Rejects `Sec-Fetch-Site: cross-site` on mutating/private API routes (while permitting top-level `GET` OAuth callback redirects), blocks path traversal / `//`, and enforces `Content-Type: application/json` on JSON write routes.

---

## Environment Variables

| Variable | Default | Purpose |
| --- | --- | --- |
| `PORT` / `HOST` | `3001`/`3002`, `127.0.0.1` | Bind port & loopback interface (`VOCALCUT_ALLOW_NON_LOOPBACK=1` required to expose beyond loopback) |
| `TENSORTRACT_API_URL` | `http://127.0.0.1:8765` | Upstream Python inference server base URL |
| `VOCALCUT_ENGINE_TOKEN` | Read from env or `.cache/local-engine.token` | Attached as `X-VoxFigura-Engine-Token` when proxying to `engine/server.py` |
| `VOCALCUT_FFMPEG` | Auto-detected / bundled `ffmpeg` | Path to FFmpeg executable for Studio & Card encoding |
| `HOSTED_ORIGINS` | Same-origin / configured domains | Allowed origins for `hosted-zhihu.mjs` behind Nginx |
| `ZHIHU_ACCESS_SECRET` | Unset (optional env) | Optional server-side Zhihu Open Platform secret for local development |

---

## Running & Testing

```bash
npm run server            # Public local proxy (port 3001)
npm run server:hackathon  # Hackathon local proxy (port 3002)
npx vitest run tests/security-cache-proxy.test.ts src/editions/hackathon/card/card-layout.test.ts
```
