# `@vocalcut/core` — Acoustic Scheduling & Arrangement Kernel

> Part of **VoxFigura v1.1.10 (Core 2.2 M33)** · Root README: [English](../../README.md) | [简体中文](../../README.zh-CN.md) | [日本語](../../README.ja.md)

Pure, framework-agnostic TypeScript kernel powering **VoxFigura** across browser WebAssembly workers, Vite frontends, Node.js proxies, and headless Vitest test suites. All DSP timing, pitch contours, phonation interpolation, timeline editing, and command transactions execute deterministically in memory without DOM or UI framework coupling.

---

## Core Design Invariants

| Invariant | Specification |
| --- | --- |
| **Time Grid** | Unified **`48,000 Hz` integer samples** (`SAMPLE_RATE_HZ = 48000`) and half-open intervals `[start_smp, end_smp)` |
| **Subglottal Pressure** | Strictly **`Pa`** (`0.0 .. 1600.0 Pa`). Conversion to native `dPa` (`* 10`) occurs exclusively at the Python / VTL native boundary |
| **Zero Silent Clamping** | Invalid, `NaN`/`Inf`, or out-of-range inputs are rejected via structured `{ ok: false, error: { code: 'out_of_range', field, value, allowed, hint } }` results (`fail()` / `outOfRange()`) |
| **Stop Rigid Floors** | Plosive closure `>= 10 ms`, release `>= 1 ms` (`STOP_RIGID_FLOOR`); compression below floor returns `rigid_floor` |
| **Schema Source of Truth** | All project types in `src/types.ts` mirror `schema/project.schema.json` and are validated by `validateProject()` |

---

## Module Map (`packages/core-ts/src/`)

| Module | Responsibility |
| --- | --- |
| `types.ts` | Canonical `VcProject`, `Clip`, `Syllable`, `SegmentAnchor`, `PhonationAnchor`, `TRACT_PARAM_LIMITS`, `GLOTTIS_M27_LIMITS`, range validators (`checkRange`, `assertInRange`, `assertValidF0Hz`) |
| `qta.ts` | Prom-on et al. (2009) **3rd-order critically damped qTA** pitch target evaluator (`evalF0`, `toneLevelsToQtaTargets`), residual feathering, vibrato, and pin segments |
| `phonation.ts` | **6-regime phonation interpolation** (`modal`, `breathy`, `whispery`, `whisper`, `creaky`, `falsetto`): step-hold semantics (`heldPhonationAt`) for scrubbers and 10D direct linear interpolation (`evaluatePhonationAnchorsAt`) |
| `scheduler.ts` | Unified speech & singing scheduler (`schedule()`): consonant lead-time budgeting (`nucleus_on_beat`), rest accumulation, instrumental-note skipping, dynamics-to-pressure (`p`–`fff`), dense 5 ms track emission |
| `score-notation.ts` | Multi-dialect Jianpu numbered-score DSL parser (`parseScoreNotation` for `je`, `sparks-nmn`, `jianpu-ly`, `jianpu-player`, `fanqie`) with octave marks, tuplets, `@rit` / `@tempo` / `@hold`, and dynamics |
| `retime.ts` | Piecewise-linear boundary retiming (`retime()`): keeps rigid stop releases/transitions fixed, scales elastic nuclei, enforces `minRigidSmp`, and shifts downstream anchors & F0 targets in lockstep |
| `command-bus.ts` | Stateful `CommandBus` + `UndoRedoStack` + hardened **RFC 6902 JSON Patch** engine (`applyJsonPatch`, `diffJsonPatch`) blocking `__proto__` / `constructor` / `prototype` keys and out-of-bounds array indices |
| `textgrid.ts` | Bidirectional Praat `TextGrid` (`ooTextFile`) & `PitchTier` parser/serializer (`parseTextGrid`, `projectToTextGrid`, `exportPitchTier`, `parsePitchTier`) |
| `continuum.ts` | 1D/2D articulatory continuum matrix generator (`buildContinuum2D`, `alignContinuumLandmarks`) with obstruent-protection guards |
| `dialect.ts` | Non-recursive lexical & post-lexical dialect tone sandhi rule engine (`applyDialectSandhi`, `MANDARIN_DIALECT_PACK`, `CANTONESE_DIALECT_PACK`) |
| `tool-registry.ts` | Safe AI editor tool definitions & bounded schema guards |
| `project-validation.ts` | Runtime JSON Schema validator (`validateProject`, `validateAgainstSchema`) against `schema/project.schema.json` |

---

## Quick Usage

```ts
import {
  CommandBus,
  SAMPLE_RATE_HZ,
  applyJsonPatch,
  retime,
  schedule,
} from '@vocalcut/core';

// 1. Schedule a 120 BPM singing phrase with consonant lead-time
const scheduled = schedule({
  bpm: 120,
  f_ref_hz: 220,
  syllables: [
    {
      id: 'sy_1',
      text: '来',
      note_hz: 293.66,
      note_beats: 1,
      segments: [
        { id: 'sg_1_onset', ipa: 'l', role: 'onset', voiced: true, preferred_ms: 80 },
        { id: 'sg_1_nuc', ipa: 'aɪ', role: 'nucleus', voiced: true, preferred_ms: 400 },
      ],
    },
  ],
});

if (scheduled.ok) {
  console.log(`Total duration: ${scheduled.value.total_smp / SAMPLE_RATE_HZ}s`);
}

// 2. Dispatch reversible semantic edits via CommandBus
const bus = new CommandBus(initialProject);
const outcome = bus.execute({
  op: 'f0.set_vibrato',
  args: { syllable_id: 'sy_1', enabled: true, rate_hz: 5.5, depth_cents: 45 },
});
if (outcome.ok) {
  bus.undo(); // Deterministic inverse JSON Patch rollback with monotonic revision++
}
```

---

## Testing

From the repository root:

```bash
npm run typecheck
npx vitest run tests/core.test.ts tests/phase1-audit-fixes.test.ts tests/project-schema.test.ts
```

---

## License

Licensed under **GPL-3.0-or-later**. See the root [LICENSE](../../LICENSE) and [DISCLOSURE.md](../../DISCLOSURE.md).
