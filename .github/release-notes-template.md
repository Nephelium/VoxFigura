# VoxFigura vX.Y.Z (Core 2.2 M33)

> **English** | [简体中文](#简体中文) | [日本語](#日本語)

---

## English

### Highlights
- **Feature / Fix 1**: Brief summary of the change and user impact.
- **Feature / Fix 2**: Brief summary of the change and user impact.
- **Localization**: Synchronized `zh-CN` / `en` / `ja` updates verified with `npm run check:i18n`.

### Upgrade & Compatibility Notes
- Project format `.vcproj` compatibility notes and any model/runtime notes.

---

## 简体中文

### 本版亮点
- **功能 / 修复 1**：简要说明改动内容与用户收益。
- **功能 / 修复 2**：简要说明改动内容与用户收益。
- **多语言同步**：同步更新简体中文 / English / 日本語三语界面、官网与文档，并通过 `npm run check:i18n` 校验。

### 升级与兼容说明
- `.vcproj` 工程兼容性与运行环境注意事项。

---

## 日本語

### 主な変更点
- **機能・修正 1**：変更内容とユーザーへの利点を簡潔に記載します。
- **機能・修正 2**：変更内容とユーザーへの利点を簡潔に記載します。
- **三言語同期**：簡体字中国語・English・日本語の UI・公式サイト・ドキュメントを同期更新し、`npm run check:i18n` で検証済みです。

### アップグレードと互換性に関する注記
- `.vcproj` プロジェクト形式の互換性および動作環境上の留意点。

---

## Downloads & SHA-256 Verification

| Platform | Artifact | Version | Size | SHA-256 | Download |
| :--- | :--- | :---: | ---: | :--- | :--- |
| **Windows x64 Portable** | `VoxFigura-public-X.Y.Z-win-x64-cpu-api-local.exe` | `vX.Y.Z` | `TBD MiB` | `<64-hex-sha256>` | [CN Mirror](https://www.phonetictoolbox.com/voxfigura/downloads/VoxFigura-public-X.Y.Z-win-x64-cpu-api-local.exe) · [GitHub Release](https://github.com/Nephelium/VoxFigura/releases) |
| **Android Offline Full** | `VoxFigura-android-A.B.C-offlineFull-release.apk` | `vA.B.C` | `TBD MiB` | `<64-hex-sha256>` | [CN Mirror](https://www.phonetictoolbox.com/voxfigura/downloads/VoxFigura-android-A.B.C-offlineFull-release.apk) · [Android Releases](https://github.com/Nephelium/VoxFigura-Android/releases) |
| **Android Lite** | `VoxFigura-android-A.B.C-lite-release.apk` | `vA.B.C` | `TBD MiB` | `<64-hex-sha256>` | [CN Mirror](https://www.phonetictoolbox.com/voxfigura/downloads/VoxFigura-android-A.B.C-lite-release.apk) · [Android Releases](https://github.com/Nephelium/VoxFigura-Android/releases) |
| **Live Web App** | Pure-browser WASM + 9-Model Web ONNX | `vX.Y.Z` | — | — | [CN Mirror](https://www.phonetictoolbox.com/voxfigura/app/) · [GitHub Pages](https://nephelium.github.io/VoxFigura/app/) |
| **Credits & References** | 146 Academic References & Open-Source Licenses | `vX.Y.Z` | — | — | [CN Mirror](https://www.phonetictoolbox.com/voxfigura/credits/) · [GitHub Pages](https://nephelium.github.io/VoxFigura/credits/) |

### Checksum Verification Commands

```powershell
# Windows (PowerShell)
Get-FileHash -Algorithm SHA256 .\VoxFigura-public-X.Y.Z-win-x64-cpu-api-local.exe
```

```bash
# Linux / macOS
sha256sum VoxFigura-public-X.Y.Z-win-x64-cpu-api-local.exe
```

<!--
Pre-Release Checklist (remove before publishing):
- [ ] package.json, README.md, README.zh-CN.md, README.ja.md version & SHA-256 updated in lockstep
- [ ] scripts/portable/README.txt reviewed in zh-CN / en / ja
- [ ] npm run typecheck && npm test && npm run check:i18n && npm run check:publish-guard passed
- [ ] Clean-machine Windows x64 portable smoke test passed
-->
