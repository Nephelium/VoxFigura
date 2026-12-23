# VoxFigura Node.js Proxy & Hosted AI Relay (`server/`)

> Part of **VoxFigura v1.1.10 (Core 2.2 M33)** · Root README: [English](../README.md) | [简体中文](../README.zh-CN.md) | [日本語](../README.ja.md)

Lightweight zero-external-dependency HTTP/1.1 proxy, static server (for portable desktop builds), FFmpeg media transcoding worker, and hosted AI relay built on native Node.js 22+ APIs.

---

## Entry Points & Modules

| File | Mode | Default Port | Responsibility |
| --- | --- | --- | --- |
| `index.mjs` | Dev / Local Engine | `3001` | Starts shared proxy + card encoding |
| `portable.mjs` | Windows Portable EXE | `26751` | Serves built `dist-public-engine` bundle with HTTP `206` range streaming, spawns bundled Python engine (`ENGINE_PORT=0`, `VOCALCUT_CPU_ONLY=1`), wires `VOCALCUT_ASR_CACHE_DIR` |
| `hosted-ai.mjs` | Static Hosted Web (`web`) | `26763` | Public reverse-proxy relay for hosted DeepSeek / BYOK AI endpoints (`/voxfigura/app/api/ai/*`, `HOSTED_ORIGINS` Origin guard) |
| `proxy.mjs` | Shared Core | — | Loopback `Host`/Origin/`Sec-Fetch-Site` enforcement, `64 MiB` body cap, BYOK LLM/DeepSeek ASR forwarding (never logging secrets), `/api/app/update-check` HTTPS whitelist, streaming SSE/NDJSON relay |
| `card-encoding.mjs` | Shared | — | Async job queue encoding browser-rendered frames + WAV into MP4 (`libx264`) or palette-optimized GIF via FFmpeg |
| `studio-encoding.mjs` | Shared | — | Stage timeline MP4 export & audio transcoding (`WAV` → `FLAC` / `MP3` / `M4A`) via FFmpeg |
| `explore-fetch.mjs` | Shared | — | SSRF-hardened public webpage fetcher for the Phonetic Explore reader (`/api/explore/fetch-url`) |
| `hosted-quota.mjs` | Shared | — | Per-IP daily quota, concurrency cap, and turn-continuation token tracking for hosted AI |
| `user-data-store.mjs` | Shared | — | Origin-independent backup of user-built lexicons (`/api/user-data/lexicon`, `/api/user-data/lexicon/book`): atomic per-book JSON files with `.bak`, digest-based file names, 16 MiB manifest / 64 MiB book caps, newer-wins merge that never lets an empty copy replace a non-empty one |
| `portable-cache.mjs` | Portable Only | — | Allowlisted cache discovery & cleanup under `%LOCALAPPDATA%/VoxFigura` (`/api/portable/cache*`, HTTP `404` when not portable) respecting active `.lock` guards |

---

## Security Guarantees

1. **Credential Isolation**: Server API keys, user BYOK headers (`X-LLM-BYOK-Key`), and `X-VoxFigura-Engine-Token` are stripped from logs, error messages, and cross-origin forwards.
2. **CSRF & Content-Type Hardening**: Rejects `Sec-Fetch-Site: cross-site` on API routes, blocks path traversal / `//`, and enforces `Content-Type: application/json` on JSON write routes.

---

## Environment Variables

| Variable | Default | Purpose |
| --- | --- | --- |
| `PORT` / `HOST` | `3001`, `127.0.0.1` | Bind port & loopback interface (`VOCALCUT_ALLOW_NON_LOOPBACK=1` required to expose beyond loopback) |
| `TENSORTRACT_API_URL` | `http://127.0.0.1:8765` | Upstream Python inference server base URL |
| `VOCALCUT_ENGINE_TOKEN` | Read from env or `.cache/local-engine.token` | Attached as `X-VoxFigura-Engine-Token` when proxying to `engine/server.py` |
| `VOCALCUT_USER_DATA_DIR` | Dev `.cache/user-data`, portable `%LOCALAPPDATA%/VoxFigura/UserData` | Root of the user lexicon backup (`lexicon/` subdirectory) |
| `VOCALCUT_FFMPEG` | Auto-detected / bundled `ffmpeg` | Path to FFmpeg executable for Studio & Card encoding |
| `HOSTED_ORIGINS` | Same-origin / configured domains | Allowed origins for `hosted-ai.mjs` behind Nginx |

---

## Running & Testing

```bash
npm run server
npx vitest run tests/security-cache-proxy.test.ts tests/hosted-ai.test.ts tests/card-layout.test.ts
```
