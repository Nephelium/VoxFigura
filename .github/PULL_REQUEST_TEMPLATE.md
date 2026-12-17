## Summary

<!-- Briefly explain what this PR changes and why. -->

Closes #

## Scope of Changes

- [ ] Frontend Workbench (`src/`)
- [ ] Core / G2P / Viewport / Model Adapters (`packages/`)
- [ ] Local Python Engine (`engine/`) or Node Proxy (`server/`)
- [ ] Desktop Shell (`src-tauri/`) or Packaging (`scripts/`)
- [ ] Website / Credits (`website/`) or Documentation (`README*.md`, `docs/`)

## Mandatory Trilingual Sync (`zh-CN` / `en` / `ja`)

- [ ] Every added or modified user-facing string is updated atomically in `zh-CN`, `en`, and `ja` (zero `TODO`/`TBD` stubs, zero hardcoded CJK in `.vue` templates or website HTML).
- [ ] Phonetics & product terminology matches [docs/i18n-glossary.md](./docs/i18n-glossary.md) (IPA / extIPA / VoQS symbols, model names, and units preserved verbatim; zero Simplified-Chinese character leaks in Japanese).
- [ ] If `packages/vocal-tract-view/` was modified, identical bytes were mirrored to `public/vocal-tract/`.
- [ ] If version, release artifacts, or top-level features changed, `README.md`, `README.zh-CN.md`, and `README.ja.md` remain in exact structural parity.
- [ ] N/A (purely internal refactor with zero user-facing copy or doc changes).

## Core Engineering Invariants

- [ ] Timeline uses `48,000 Hz` integer samples `[start_smp, end_smp)` and pressure uses `Pa` (`0–1600 Pa`) across UI/adapters (`dPa = Pa * 10` only at Python/VTL boundary).
- [ ] Zero silent clamping on out-of-range inputs; frozen Core 2.2 (M33) weights and official model names are preserved.
- [ ] UI changes use CSS tokens (`var(--token)`), shared components (`IconSvg`, `CustomSelect`, `CompactSlider`, `SplitPane`), zero UI emojis, and were verified across `neumorphism`, `glass`, and `brutal` skins (light & dark).
- [ ] No secrets, `.env.local`, machine paths, or restricted third-party tables were staged.

## Verification Results

- [ ] `npm run typecheck`
- [ ] `npm test`
- [ ] `npm run check:i18n`
- [ ] `npm run check:publish-guard`
- [ ] `python -B -m unittest discover -s engine/tests` (if `engine/` touched)
- [ ] `npm run build` / `npm run build:engine` (if frontend/build touched)

<!-- Include screenshots or audio/benchmark notes where relevant. -->
