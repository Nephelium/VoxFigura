# `@vocalcut/vocal-tract-view` — Standalone 2D / 3D Anatomical Vocal Tract Viewport

> Part of **VoxFigura v1.1.10 (Core 2.2 M33)** · Root README: [English](../../README.md) | [简体中文](../../README.zh-CN.md) | [日本語](../../README.ja.md)

Zero-framework-dependency **2D Midsagittal Canvas/SVG & 3D Three.js Anatomical Vocal Tract** component package, ported from `PhoneticToolbox v3` and enhanced in **VoxFigura v1.1.10** for interactive phonetic education, live articulatory reconstruction, and standalone third-party embedding.

> **Mirror Parity Requirement**: Core runtime modules in `packages/vocal-tract-view/` are mirrored byte-for-byte into `public/vocal-tract/` for direct browser asset loading. Any edit to `geometry.mjs`, `anatomy.mjs`, `scene.js`, `embed.mjs`, `i18n.mjs`, `manifest.json`, or `locales/*.mjs` must be synced to `public/vocal-tract/` (enforced by `npm run check:i18n` and `tests/synthesis-page-fixes.test.ts`).

---

## Features

- **Dual Interactive Views**: Instant switching between **2D sagittal MRI-inspired cross-section** (tongue body/tip/dorsum/root contour overlays, velum, palate, teeth, epiglottis, hyoid, nasal cavity) and **3D JD2 head/neck anatomical mesh** via Three.js + `OrbitControls`.
- **Interactive Direct Manipulation**: Click-and-drag oral articulators (`TT`, `TB`, `TC`, `TR`, jaw, lips, velum, hyoid) with real-time inverse coordinate callbacks and texture disposal cleanup (`dispose()`).
- **Narrow-Container Safety**: Responsive scaling guard keeps horizontal anatomical span centered without clipping inside compact cards or mobile frames.
- **Speaker Presets & Locales**: Ships factory geometry & IPA/Pinyin presets for `JD2`, `W02`, `JD2-2D`, and `W02-2D` plus localized anatomical tooltips (`zh-CN`, `en`, `ja`).
- **Self-Contained Demo**: Includes `demo.html`, `presentation-metadata.json`, and bundled `vendor/three.module.js`.

---

## Package Layout

| Path | Description |
| --- | --- |
| `embed.mjs`, `embed.css` | Primary public API (`mountVocalTract(container, options)`) |
| `scene.js`, `geometry.mjs`, `anatomy.mjs`, `jd2-jaw.mjs` | 2D sagittal contour math, nasal cavity registration, jaw kinematics, viewport framing |
| `head-model.mjs`, `face-model.mjs`, `airway-mesh.mjs`, `surface-contact.mjs` | 3D anatomical mesh assembly, facial carrier deformation, airway & rigid contact visualization |
| `controls.mjs`, `model-pinch.mjs`, `stage-reference.mjs`, `theme.js` | Drag interaction handles, pinch/zoom gestures, reference overlays, CSS theme tokens |
| `locales/{zh-CN,en,ja,loaders}.mjs`, `i18n.mjs` | Multilingual UI strings & VTL parameter labels (`40–600 Hz`, phonation labels) |
| `factory/{JD2,JD2-2D,W02,W02-2D}/` | VocalTractLab speaker anatomy & calibrated phoneme presets |
| `assets/{head.json,nasal.json,nasal-section.mjs}` | Static skull, palate, and nasal section geometry |
| `vendor/` | Vendored Three.js ES module & `OrbitControls.js` (`MIT`) |

---

## Quick Integration (Plain HTML / Any Framework)

Because ES Modules require HTTP(S) rather than `file://`, serve the directory statically (`npx serve .` or via Vite `public/vocal-tract/`):

```html
<script type="importmap">
  {
    "imports": {
      "three": "./vendor/three.module.js"
    }
  }
</script>

<div id="tract-stage" style="width: 640px; height: 480px;"></div>

<script type="module">
  import { mountVocalTract } from './embed.mjs';

  const metadata = await fetch('./presentation-metadata.json').then((r) => r.json());
  const view = await mountVocalTract(document.getElementById('tract-stage'), {
    metadata,
    state: initialVtlPoseState,
    view: 'model', // 'sagittal' (2D) | 'model' (3D)
    locale: 'zh-CN',
    pose: async (nextPose) => {
      const res = await fetch('/api/vtl/pose', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(nextPose),
      });
      return res.json();
    },
  });
</script>
```

---

## Local Verification

```bash
npx vitest run tests/synthesis-page-fixes.test.ts tests/tongue-lip-clip.test.ts tests/live-head-3d.test.ts
```

---

## License

Derived from `PhoneticToolbox v3` and `VocalTractLab 2.4` (**GPL-3.0-or-later**). `vendor/three.core.js`, `vendor/three.module.js`, and `vendor/OrbitControls.js` are distributed under the **MIT** License (see `vendor/THREE-LICENSE.txt`).
