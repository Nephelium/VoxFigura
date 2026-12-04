# Build, Packaging & Tooling Scripts (`scripts/`)

Automation toolchain for multi-edition frontend builds, strict bundle isolation checks, browser WASM/ONNX asset packing, local Python engine startup, reference library preparation, and Windows single-file EXE packaging.

---

## Build, Verification & Dev Launchers

| Script | Purpose |
| --- | --- |
| `build-edition.mjs` | Invokes Vite (`web`, `web-local`, `public`, `hackathon`, `hackathon-web`) with optional `--outDir` guard and automatically chains `check-edition.mjs` (+ `check-web-model.mjs` for static web modes) |
| `check-edition.mjs` | Audits built `dist-*` directories and `src/editions/public.ts` imports to guarantee zero hackathon credentials, Liu Kanshan assets, or `contest-routes`/`hosted-zhihu` server leaks enter `public` builds |
| `check-web-model.mjs` | Cryptographically verifies every asset inside `browser-models/manifest.json` against `assets/web-synthesis/inputs.lock.json` and verifies `swift-f0-0.3.0.onnx` matches `scripts/portable/inputs.lock.json` |
| `browser-model-pack.ts` | Vite plugin emitting content-hashed browser ONNX models, lexicons, and default IPA poses for static web builds (`web`, `hackathon-web`, `web-local`) |
| `browser-vtl-runtime.ts` | Vite plugin staging pinned Pyodide 0.29.3 + NumPy + SciPy + OpenBLAS + Emscripten `vocal-runtime.zip` (`.vfpack`) & `corresponding-source.zip` with SHA-256 verification |
| `start-engine.mjs` | Cross-platform Python 3.11+ engine launcher (`npm run engine`); discovers `.venv` / `VOCALCUT_PYTHON`, manages `.cache/local-engine.token`, and supports `--setup-asr` via `setup-asr.py` |
| `check-browser-pitch.cjs`, `check-browser-pitch-parity.mjs`, `check-browser-synthesis.cjs` | Playwright / Node headless browser parity checks for F0 contours and synthesis output |

---

## Data Preparation & Asset Builders

- `build_ja_accent_dict.py` — Extracts read-only 408,422-entry Tokyo Japanese pitch-accent shards (`public/vocal-tract/assets/ja-accent-v1/*`, Modified BSD).
- `build-ipa-modifiers.py` — Builds JD2 19D articulatory diacritic deltas from calibrated presets.
- `compile-browser-lexicon.py` & `prepare-browser-default-ipa-poses.py` — Precompiles gzipped browser lexicons & pose banks during static builds.
- `measure_ipa_vowel_formants.py`, `measure_ipa_vowel_transfer.py`, `package_ipa_textgrids.py`, `voqs_references.py`, `prepare_ipa_references.py`, `generate-anatomy-registrations.mjs` — Offline measurement & registration utilities for the IPA/VoQS reference library.
- `export_onnx_models.py` & `extract_voqs_m33_presets.py` — ONNX export & M33 VoQS preset calibration helpers.

---

## Windows Single-File Portable Pipeline (`scripts/portable/`)

| File | Purpose |
| --- | --- |
| `inputs.lock.json` | Cryptographic lockfile pinning byte sizes & SHA-256 hashes of every bundled wheel, CPython/Node binary, 7zr, FFmpeg, VTL DLL, and all 9 M33 ONNX models + sidecars |
| `build.py` | Assembles clean staging tree from allowlists, runs `encode_references.py` (192 kbps CBR MP3 with repaired tail & sample-exact verification), builds `src-tauri` release binary, and constructs the self-extracting EXE |
| `verify.py` | Automated end-to-end EXE verification suite: checks SHA-256, extracts to a temporary path with Chinese characters & spaces, boots Node + Python CPU engine in isolation, and verifies local inference & clean exit |

---

## Common Workflows

```bash
npm run build                  # Static public web build + isolation & hash checks -> dist-public/
npm run build:hackathon:web    # Static Zhihu edition build -> dist-hackathon-web/
npm run engine                 # Boot local Python VTL + Core 1.0.0 M33 engine (port 8765)
npm run portable:public        # Build Windows single-file EXE (public edition)
npm run portable:hackathon     # Build Windows single-file EXE (hackathon edition)
```
