# `@vocalcut/g2p` — Multilingual Text-to-IPA & Numbered-Score Parser

> Part of **VoxFigura v1.1.10 (Core 2.2 M33)** · Root README: [English](../../README.md) | [简体中文](../../README.zh-CN.md) | [日本語](../../README.ja.md)

Framework-independent grapheme-to-phoneme (G2P), narrow IPA tokenization, dialect & historical Chinese romanization, Tokyo Japanese pitch-accent planner, and Jianpu score parser for **VoxFigura**. Runs identically in browser ES modules (respecting Vite's `BASE_URL` for subpath deployments) and Node.js / Vitest tests (with automatic filesystem fallback).

---

## Supported Languages & Phonetic Systems

| Language / Mode | Capabilities | Backing Assets / Algorithms |
| --- | --- | --- |
| **Mandarin Chinese** | 4 IPA mapping standards + Hanyu Pinyin, automatic erhua rules, tone sandhi, parenthetical Pinyin overrides | `state.ts`, `unt.ts`, `unt-rules.json`, `ipa-data.json`, `reading-repairs.ts` |
| **English** | Word-to-CMUdict Arpabet lookup, syllabic IPA conversion, stressed syllable split, phrase-end & linking checks | `text-readings.ts`, `text-prosody.ts`, `text-sandhi.ts`, `public/vocal-tract/assets/cmudict.dict` |
| **Japanese** | Kana-to-mora narrow IPA (`ɯᵝ`, `t͡ɕ`, `ŋ`, geminates), Romaji conversion, sharded lexical kanji readings, **Tokyo High/Low pitch accent** contour synthesis | `kana-readings.ts`, `romaji-readings.ts`, `japanese-dictionary.ts`, `japanese-accent.ts`, `ja-mfa-v3/*`, `ja-accent-v1/*` (16 shards, 408,422 entries, 2.34 MB) |
| **Korean** | Hangul narrow-IPA lookup (43 phonemes aligned to M33 Seoul Corpus) and phonological assimilation rules | `korean-dictionary.ts`, `korean-g2p.ts`, `ko-mfa-v2/*` (16 shards, 55,260 entries) |
| **Cantonese** | Simplified/Traditional character choices, longest-match polyphone word disambiguation (5→2 chars), Jyutping-to-narrow-IPA with tone contours & checked finals | `cantonese-dictionary.ts`, `multilang-g2p.ts`, `yue-jyutping-v1/{chars,words}.tsv.gz` (32,694 chars / 31,952 words) |
| **Historical Chinese & Sinitic Dialects** | 20 diachronic reconstruction schemes (Old Chinese through Early Republican) and flagship modern Sinitic dialect lexicons (Taiwanese Hokkien, Hakka, Sichuanese, Shanghainese) | `historical-chinese-dictionary.ts`, `sinitic-dialect-dictionary.ts`, `mc-qieyun-v1/*`, `sinitic-dialects-v1/*` |
| **Spanish** | Orthographic stress assignment, syllabification, lenition & narrow IPA transcription | `multilang-g2p.ts` (`spanishWordToNarrowIpaSyllables`, `reviewSpanishWord`) |
| **Raw `[IPA]` & Pausing Grammar** | Mixed prose + bracketed/bare `[IPA]` tokenization, VoQS `{F ... F}` scope preservation, IPA/extIPA pause grammar (`0 ms` `.` syllable break / space / `‿` linking, `80 ms` `(.)`, `180 ms` `\|` / `(..)` / `,`, `350 ms` `‖` / `(...)` / outside `.`, timed pauses `(0.5s)` / `(250ms)` / `(1.3 sec)` up to `5000 ms`) | `text-tokens.ts` (`mixedSpeechTokens`, `splitIpaSpanTokens`, `parseExtIpaPause`, `extractChunkOnlyPause`, `IPA_SPACE_PAUSE_MS`, `IPA_SHORT_PAUSE_MS`, `IPA_MEDIUM_PAUSE_MS`, `IPA_LONG_PAUSE_MS`) |
| **Jianpu Numbered Score** | Universal keyboard Jianpu bridge re-exported for lyrics + notation sync | `numbered-score.ts` (`readNumberedScore`) |

---

## Module Architecture (`packages/g2p-ts/src/`)

- **Zero UI Coupling**: UI i18n and font helpers are abstracted behind `shims.ts`; dictionaries lazily load compressed `.tsv.gz` shards on demand.
- **Subpath-Safe Asset URLs**: `cantonese-dictionary.ts`, `japanese-dictionary.ts`, `japanese-accent.ts`, and `text-readings.ts` resolve dictionary paths relative to `import.meta.env.BASE_URL` (supporting both `/` and `/voxfigura/app/` or `/VoxFigura/`), with `node:fs/promises` + `node:zlib` fallback under Node.js.

---

## Quick Usage

```ts
import {
  analyzeJapaneseAccent,
  cantoneseHanziChoices,
  jyutpingToNarrowIpa,
  mixedSpeechTokens,
  reviewText,
  spanishWordToNarrowIpaSyllables,
} from '@vocalcut/g2p';

// Mixed Mandarin / English tokenization with IPA pause grammar
const tokens = mixedSpeechTokens('对比 [swan⁵¹] 和 [swɒn]. {F fɔlˈsɛtoʊ F}');

// Cantonese Jyutping to narrow IPA
const ipa = jyutpingToNarrowIpa('saam1'); // 'saːm˥˥'
const choices = cantoneseHanziChoices('粵'); // ['jyt̚˨']

// Spanish narrow IPA
const es = spanishWordToNarrowIpaSyllables('español');
```

---

## Testing

```bash
npx vitest run packages/g2p-ts/src/g2p.test.ts tests/pronunciation-dictionaries.test.ts tests/voqs-and-ipa-grammar.test.ts
```

---

## License & Dictionary Attributions

Code is licensed under **GPL-3.0-or-later**. Bundled offline lexicons carry their respective upstream open licenses (documented in full in [THIRD_PARTY.md](../../THIRD_PARTY.md) and `public/licenses/`): CMUdict (`BSD-2-Clause`), Japanese MFA v3 (`CC BY 4.0`), NAIST-JDIC / `ja-accent-v1` (`Modified BSD License`), Rime Cantonese (`CC BY 4.0`), and Unicode Unihan (`Unicode License V3`).
