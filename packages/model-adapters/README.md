# `@vocalcut/model-adapters` — Typed Engine & Neural Model Transports

> Part of **VoxFigura v1.2.1 (Core 2.3 M33)** · Root README: [English](../../README.md) | [简体中文](../../README.zh-CN.md) | [日本語](../../README.ja.md)

Standardized TypeScript client transport layer bridging the VoxFigura frontend to both **VocalTractLab 2.4** (Pyodide WebAssembly in static browser builds or native DLLs via the local Python service) and **VoxFigura Core 2.3 (M33)** ONNX inference endpoints.

---

## Key Components (`packages/model-adapters/src/`)

| File | Role |
| --- | --- |
| `engine-transport.ts` | **`VocalEngineTransport`** (`defaultVtlTransport`): routes geometry queries, pose snapshots, batch continuums, offline/streaming synthesis, and live articulatory pull |
| `m27-adapter.ts` | **`M27Adapter`** (`defaultM27Adapter`): handles 50 Hz 33D M33 / 27D acoustic-to-articulatory reconstruction, 252-vocab narrow IPA speech & singing alignment, 24 kHz `Tract2Vox-Lite` V5.1-Hybrid-TD-FIR neural resynthesis, realtime streaming, held previews, and SenseVoice ASR |
| `browser-vtl-client.ts` | Singleton client & request serialization queue for the Pyodide + Emscripten VTL 2.4 Web Worker |
| `browser-vtl.worker.ts` | Web Worker executing `bridge.py`, NumPy/SciPy, and `vocal-runtime.zip` completely client-side |
| `browser-vtl-assets/` | Pinned Emscripten runtime bundle (`vocal-runtime.zip`), Pyodide bridge (`bridge.py`), and GPL-compliant `corresponding-source.zip` |

---

## Transport Routing & Parity Contract

1. **Dual-Mode Execution (`VocalEngineTransport`)**:
   - In **Static Web Mode (`__APP_STATIC_WEB__`)**: pose/synthesis calls execute inside `BrowserVtlClient` / Pyodide VTL WASM with fallback to `/prewarm/*` assets (no dead HTTP probes).
   - In **Desktop / Local Engine Mode**: requests proxy over `/api/vtl/*` and `/api/m27/*` to the local Python engine (`127.0.0.1:8765` or dynamic portable port), with subpath normalization via `BASE_URL`.
2. **Structured Error Fidelity**:
   - Both adapters parse HTTP error JSON and preserve exact `CoreErrorCode` (`out_of_range`, `rigid_floor`, `validation_error`, `device_unavailable`, `model_unavailable`, `not_found`, `unauthorized`) along with `allowed: { min, max, unit }` and structured hints — never flattening range rejections into generic errors.
3. **Timeout Tiers**:
   - Interactive pose / preview calls use short cancellable `AbortSignal`s; full recording reconstruction (`/api/m27/reconstruct`) configures a `180 s` client budget aligned with the `185 s` Node proxy and `200 s` Python socket timeout.
4. **Enforced Usage Boundary**:
   - Direct `fetch('/api/vtl/...')` or `fetch('/api/m27/...')` calls inside `src/` are prohibited and guarded by automated Vitest checks (`tests/review-2026-11-26-fixes.test.ts`).

---

## Quick Usage

```ts
import { defaultM27Adapter, defaultVtlTransport } from '@vocalcut/model-adapters';

// Check engine metadata & request a 19D VTL pose
const meta = await defaultVtlTransport.fetchMeta();
const pose = await defaultVtlTransport.requestPose({
  speaker: 'JD2',
  params: jd2NeutralParams19,
  glottis: { f0_hz: 125, pr_pa: 800 },
});

// Neural resynthesis with V5.1-Hybrid-TD-FIR (supports M33 33D lossless + 27D fallback)
const resynth = await defaultM27Adapter.resynthesize({
  m27_50hz_pa: frames27,
  m33_50hz_phys: frames33,
  m33_f0_hz: f0Hz,
  m33_voiced: voicedMask,
  synth_mode: 'both',
  audio_gain: 'original',
});
```

---

## Verification

```bash
npm run typecheck
npx vitest run tests/review-2026-11-26-fixes.test.ts tests/keyframe-audition-and-m33-parity.test.ts
```

---

## License

Code is licensed under **GPL-3.0-or-later**. Bundled Pyodide/Emscripten VTL runtime sources are provided in `src/browser-vtl-assets/corresponding-source.zip`; upstream runtime notices are listed in [THIRD_PARTY.md](../../THIRD_PARTY.md).
