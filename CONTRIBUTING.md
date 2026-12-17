# Contributing to VoxFigura

> Root README: [English](./README.md) | [简体中文](./README.zh-CN.md) | [日本語](./README.ja.md) · Terminology Reference: [Trilingual Glossary (`zh-CN` / `en` / `ja`)](./docs/i18n-glossary.md)

Thank you for your interest in contributing to **VoxFigura**! Whether you are fixing a bug, refining phonetics terminology across languages, improving acoustic DSP, or adding tests, this guide summarizes the setup, invariants, and verification gates required for every pull request.

---

## 1. Development Environment Setup

### Prerequisites
- **Node.js** `>= 20` (22 LTS or 24 recommended)
- **Python** `3.11+` (required only for the local physics & ONNX engine: `numpy`, `scipy`, `onnxruntime`, `soundfile`, `pillow`)
- **Rust (`stable-x86_64-pc-windows-msvc`) + MSVC Build Tools** (required only for Windows single-file Tauri 2 portable builds)

### Local Startup

```bash
# 1. Install frontend and workspace dependencies
npm install

# 2. (Recommended) Enable repository pre-commit / pre-push safety & i18n hooks
npm run setup:hooks

# 3a. Pure-browser static web mode (WASM + Web ONNX, no Python/Node backend needed)
npm run dev:web

# 3b. Full-stack local engine mode (run each in its own terminal)
npm run engine   # Python local VTL 2.4 + Core 2.2 M33 ONNX server (127.0.0.1:8765)
npm run server   # Node.js local proxy & FFmpeg media encoder (127.0.0.1:3001)
npm run dev      # Vite frontend dev server (http://127.0.0.1:5173/)
```

> **Note on External Binaries & Weights**: Large `.onnx` weights, native VTL `.dll` binaries, and personal reference audio are not committed directly to Git. Place local weights under `engine/model_bundle/` and native libraries under `engine/vtl_native/native/`, or hot-mount them in **Settings → Acoustic Engine & Models**.

---

## 2. Mandatory Trilingual Development Workflow (`zh-CN` / `en` / `ja`)

VoxFigura ships synchronized **Simplified Chinese (`zh-CN`)**, **English (`en`)**, and **Japanese (`ja`)** experiences across every user-facing surface: the Vue workbench (`src/`), splash screens, 2D/3D vocal-tract viewport (`packages/vocal-tract-view/`), official website & Credits page (`website/`), Windows portable instructions (`scripts/portable/README.txt`), root `README*.md`, and release notes.

1. **Atomic Three-Language Updates**: Every PR that adds or modifies user-facing copy **must** update `zh-CN`, `en`, and `ja` in the same PR. Do not leave `TODO` / `TBD` stubs or add raw hardcoded CJK text in Vue templates or website HTML.
2. **Single Source of Truth for Phonetics Terminology**: Follow [docs/i18n-glossary.md](./docs/i18n-glossary.md) (aligned with the *Handbook of the IPA*, VoQS, and the Phonetic Society of Japan). Never translate IPA / extIPA / VoQS symbols, official model names, physical units (`Hz`, `Pa`, `ms`, `st`, `cm`), or frozen regression utterances.
3. **Placeholder & Script Hygiene**: Interpolation placeholders (`{param}`) must match identically across all three locales; keep English free of unintended Han characters and Japanese free of Simplified-Chinese-only characters.
4. **2D/3D Viewport Mirror Parity**: Any edit to `packages/vocal-tract-view/` (`i18n.mjs`, `embed.mjs`, `locales/*.mjs`, `geometry.mjs`, `scene.js`, etc.) must be copied byte-for-byte to `public/vocal-tract/`.
5. **Automated Gate**: Run `npm run check:i18n` (and `npm run check:i18n:staged` before committing) to verify key parity, placeholders, mirror digests, and root README parity.

---

## 3. Core Engineering Invariants

Before modifying code, review [docs/CODING_STANDARDS.md](./docs/CODING_STANDARDS.md), [docs/ARCHITECTURE.md](./docs/ARCHITECTURE.md), and [docs/MODEL_INTERFACE_SPEC.md](./docs/MODEL_INTERFACE_SPEC.md). The following invariants are non-negotiable:

1. **48,000 Hz Integer Samples & Half-Open Intervals**:
   - All timeline scheduling and editing operate on `SAMPLE_RATE_HZ = 48000` integer samples and half-open intervals `[start_smp, end_smp)`.
   - Fields carry explicit unit suffixes (`_smp`, `_ms`, `_st`, `_hz`, `_pa`, `_cm`).
2. **Unified Pressure Units (`Pa`)**:
   - Subglottal pressure is strictly **`Pa`** (`0.0 .. 1600.0 Pa`) across UI, stores, `packages/*`, and HTTP JSON payloads.
   - Conversion to native `dPa` (`dPa = Pa * 10`) occurs **exclusively** inside `engine/` at the Python/VTL native boundary.
3. **Zero Silent Clamping**:
   - Never silently clamp out-of-range F0 (`> 0 Hz`; VTL physical glottis `40–600 Hz`), pressure (`0–1600 Pa`), 17/19D tract parameters, glottal parameters, or plosive rigid floors (closure `>= 10 ms`, release `>= 1 ms`).
   - Reject invalid or non-finite inputs via structured errors (`{ ok: false, error: { code: 'out_of_range', field, value, allowed, hint } }`, HTTP `400`).
4. **Frozen VoxFigura Core 2.2 (M33) Baseline & Official Model Names**:
   - The 9-slot ONNX baseline (`Vox2Tract-Lite`, `Vox2Align-Lite v2`, `Tract2Vox-Lite` V5-Hybrid-TD-FIR 24 kHz, `Vox2Spk-Lite`, `IPA2Tract-Lite` v4, `Text2Prosody-Lite` v3, `Tract2Area-Proxy` v2, `DPDFNet`, `SwiftF0`) and its paired pose banks / DSP guards are frozen. Do not swap weights, alter inference order, or restore deprecated V6 HiFiGAN paths without maintainer approval.
   - Always use official model names in code, comments, UI, and docs — never legacy aliases (`Stage 4`, `Stage 5`, `KF2Tract`).
5. **UI Consistency & Design Tokens**:
   - Zero UI emojis and zero third-party UI component libraries (Element Plus, Ant Design Vue, Naive UI, etc.).
   - Reuse `IconSvg`, `CustomSelect`, `CompactSlider`, `SplitPane`, and shared classes from `src/styles/base.css`.
   - Use CSS design tokens (`var(--token)`) from `src/styles/tokens.css` instead of hardcoded `#hex` / `rgb()` / `hsl()` values, and verify new UI across default (`neumorphism`), `glass`, and `brutal` skins in both light and dark modes.
6. **Secret, License & Privacy Hygiene**:
   - Never commit `.env.local`, API keys, tokens, machine-specific user paths, or restricted third-party corpora/tables (such as `TIMITDIC.TXT` or bundled MCPDict tables).
   - Stage files explicitly (`git add path/to/file`) rather than `git add .` or `git add -A`.

---

## 4. Required Pre-Submission Verification

Run the applicable checks from the repository root before opening a pull request:

```bash
# 1. TypeScript type-checking
npm run typecheck

# 2. Frontend & core unit tests (including schema validation)
npm test

# 3. Trilingual i18n, vocal-tract mirror, and README parity check
npm run check:i18n

# 4. Publish guard (allowlists, file size caps, secret & machine-path leak checks)
npm run check:publish-guard

# 5. Python engine tests (when modifying engine/)
python -B -m unittest discover -s engine/tests

# 6. Production web build check (when modifying frontend, assets, or build scripts)
npm run build
```

Do not bypass Git hooks with `--no-verify`.

---

## 5. Pull Requests, Issues & Licensing

- Use the repository issue forms for [bug reports](./.github/ISSUE_TEMPLATE/bug_report.yml), [feature requests](./.github/ISSUE_TEMPLATE/feature_request.yml), and [trilingual translation / phonetics terminology feedback](./.github/ISSUE_TEMPLATE/i18n_translation.yml).
- Fill out all sections of the [Pull Request Template](./.github/PULL_REQUEST_TEMPLATE.md) and include reproduction steps or screenshots for UI changes.
- By contributing to VoxFigura, you agree that your contributions will be licensed under **GPL-3.0-or-later** (see [LICENSE](./LICENSE), [THIRD_PARTY.md](./THIRD_PARTY.md), and [DISCLOSURE.md](./DISCLOSURE.md)).
