# VoxFigura Windows Desktop Shell (`src-tauri/`)

> Part of **VoxFigura v1.1.10 (Core 2.2 M33)** · Root README: [English](../README.md) | [简体中文](../README.zh-CN.md) | [日本語](../README.ja.md)

Lightweight **Tauri 2 (Rust + WebView2)** single-file portable launcher & desktop window shell for **VoxFigura** on Windows x64.

---

## Architecture (`src-tauri/src/main.rs`)

Instead of bundling WebView2 binaries, the shell relies on Microsoft Edge WebView2 already present on Windows 10/11 and embeds a locked **`7zr.exe`**, an **LZMA2 application archive**, and a trailing binary footer (`OverlayMeta`):

1. **Cryptographic Verification & First-Run Extraction**:
   - Reads `OverlayMeta` (`version`, `edition`, `port`, `archive_offset`, `archive_len`, `archive_sha256`, `extractor_offset`, `extractor_len`, `extractor_sha256`).
   - Validates `archive_offset + archive_len` / `extractor_offset + extractor_len` with integer overflow guards (`checked_add`) and verifies SHA-256 digests before unpacking into `%LOCALAPPDATA%/VoxFigura/Portable/<edition>-<version>-<hash16>/`.
   - Fast-paths subsequent launches by verifying exact existence and byte lengths of critical DLLs, ONNX models, M33 sidecar JSONs, Python runtime modules, and `server/*` files.
2. **Single-Instance & Silent Process Supervision**:
   - Acquires a Windows named mutex (`Local\VoxFigura-SingleInstance-public`) on port `26751`.
   - Spawns the bundled Node.js `server/portable.mjs` process (which in turn starts the embedded Python M33 engine) with `CREATE_NO_WINDOW`, attaches it to a Windows Job Object (`JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE`) so abnormal termination also cleans up `node.exe` / `python.exe` / `ffmpeg.exe` descendants, and performs graceful teardown when the desktop window closes.
3. **Desktop UX & Security**:
   - **Dynamic Window Icons**: Grants Tauri's `core:window:allow-set-icon` permission so the frontend can call `WebviewWindow.setIcon(...)` directly to synchronize the native window/taskbar icon when the user switches workspace palettes or uploads a custom icon.
   - **Validated External URL Opener**: Exposes `open_external_url` restricted strictly to public `https://` URLs (`validate_external_https_url` rejects credentials, non-standard ports, whitespace/control characters, `.localhost`/`.local`/`.internal` hostnames, and loopback/private/reserved IPv4 & IPv6 addresses), preventing arbitrary scheme or local-network execution.
   - **Frameless Window Controls**: Integrates minimize, maximize, close buttons cleanly without overlapping WebView top-bar popovers.

---

## Prerequisites & Commands

- **Rust Toolchain**: `stable-x86_64-pc-windows-msvc` + MSVC Build Tools
- **Verify compilation**:
  ```powershell
  cargo check --manifest-path src-tauri/Cargo.toml
  ```
- **Full Single-File Portable EXE Build** (builds Vite frontend, validates editions, collects locked runtime inputs, compiles `--release --locked`, and appends 7zr + LZMA2 payload):
  ```powershell
  npm run portable:public
  ```

See [docs/PACKAGING_WINDOWS.md](../docs/PACKAGING_WINDOWS.md) for the complete packaging & clean-machine verification specification.
