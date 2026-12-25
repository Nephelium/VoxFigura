<div align="center">

<img src="./public/app-icon.png" alt="VoxFigura Logo" width="88" height="88" />

# VoxFigura

**English** | [简体中文](./README.zh-CN.md) | [日本語](./README.ja.md)

**A Physical Vocal-Tract-Driven Workbench for Experimental Phonetics, Articulation Reconstruction, Phonetic Annotation, and Vocal Arrangement**

<br/>

<a href="https://www.phonetictoolbox.com/voxfigura/"><img src="https://img.shields.io/badge/Project_Site_%C2%B7_Demo_(CN_Mirror)-d94326?style=for-the-badge&logo=googlechrome&logoColor=white" height="36" alt="Official Project Site (CN Mirror)"/></a>&nbsp;
<a href="https://www.phonetictoolbox.com/voxfigura/app/"><img src="https://img.shields.io/badge/Launch_Live_Web_App_(CN_Mirror)-059669?style=for-the-badge&logo=vercel&logoColor=white" height="36" alt="Launch Live Web App (CN Mirror)"/></a>&nbsp;
<a href="https://www.phonetictoolbox.com/voxfigura/downloads/VoxFigura-public-1.2.1-win-x64-cpu-api-local.exe"><img src="https://img.shields.io/badge/Windows_Portable_EXE_v1.2.1-1d4ed8?style=for-the-badge&logo=windows&logoColor=white" height="36" alt="Download Windows Single-File Portable App v1.2.1"/></a>&nbsp;
<a href="https://www.phonetictoolbox.com/voxfigura/downloads/VoxFigura-android-1.2.1-offlineFull-release.apk"><img src="https://img.shields.io/badge/Android_Offline_APK_v1.2.1-0f766e?style=for-the-badge&logo=android&logoColor=white" height="36" alt="Download Android Offline Client v1.2.1"/></a>&nbsp;
<a href="https://nephelium.github.io/VoxFigura/"><img src="https://img.shields.io/badge/GitHub_Pages_Mirror-4f46e5?style=for-the-badge&logo=github&logoColor=white" height="36" alt="GitHub Pages Mirror"/></a>

<br/><br/>

[![Version](https://img.shields.io/badge/version-v1.2.1-2563eb.svg)](https://github.com/Nephelium/VoxFigura)
[![Languages](https://img.shields.io/badge/i18n-zh--CN%20%7C%20en%20%7C%20ja-0ea5e9.svg)](./docs/i18n-glossary.md)
[![Project Home](https://img.shields.io/badge/Project%20Site-phonetictoolbox.com%2Fvoxfigura-d94326.svg)](https://www.phonetictoolbox.com/voxfigura/)
[![Web App Mirror](https://img.shields.io/badge/Live%20Web%20App-CN%20Mirror-10b981.svg)](https://www.phonetictoolbox.com/voxfigura/app/)
[![GitHub Pages](https://img.shields.io/badge/GitHub%20Pages-Web%20App-6366f1.svg)](https://nephelium.github.io/VoxFigura/app/)
[![License: GPL v3](https://img.shields.io/badge/License-GPL--3.0--or--later-10b981.svg)](./LICENSE)
[![Frontend](https://img.shields.io/badge/Frontend-Vue%203%20%2B%20TypeScript%20%2B%20Three.js-42b883.svg)](./package.json)
[![Inference](https://img.shields.io/badge/Inference-Pure%20ONNX%20Runtime%20CPU%20%2B%20WASM-0284c7.svg)](#voxfigura-core-23-m33-on-device-9-model-pure-onnx-stack)
[![Desktop](https://img.shields.io/badge/Windows%20x64-Tauri%202%20Portable-1d4ed8.svg)](#option-1-windows-x64-single-file-portable-desktop-app-v121)
[![Android](https://img.shields.io/badge/Android%208.0%2B-APK%20v1.2.1-0f766e.svg)](https://github.com/Nephelium/VoxFigura-Android/releases)

[Project Site (CN)](https://www.phonetictoolbox.com/voxfigura/) · [Live Web App (CN)](https://www.phonetictoolbox.com/voxfigura/app/) · [Credits & References](https://www.phonetictoolbox.com/voxfigura/credits/) · [GitHub Pages Site](https://nephelium.github.io/VoxFigura/) · [GitHub Pages App](https://nephelium.github.io/VoxFigura/app/) · [Pronunciation Explorer](#pronunciation-explorer--interactive-user-guide) · [Nine Core Modules](#nine-core-modules--interface-previews) · [M33 9-Model Stack](#voxfigura-core-23-m33-on-device-9-model-pure-onnx-stack) · [Architecture & Docs](#architecture--module-documentation-index) · [Quick Start](#quick-start--multi-platform-deployment)

</div>

---

**VoxFigura** is an all-in-one, physical vocal-tract-driven workbench built for linguistics and experimental phonetics research, vocal pedagogy, and phonetic science communication. It unifies workflows traditionally scattered across 3D articulatory synthesizers (VocalTractLab 2.4), Praat TextGrid annotation, neural vocoders, dialect tone fieldwork, numbered-score vocal arrangement, and nonlinear video editing into a single project format (`.vcproj`) anchored on a drift-free **48,000 Hz integer-sample** timeline with half-open intervals `[start_smp, end_smp)`.

In **v1.2.1 (Core 2.3 M33)**, VoxFigura upgrades **six of its seven self-trained neural models** while keeping all ONNX I/O contracts unchanged across an **on-device 9-slot pure ONNX Runtime stack (81.46 M parameters · 161.58 MiB total; 7 self-trained core models totaling 78.85 M · 151.44 MiB + 2 third-party open-source frontends `DPDFNet2` / `SwiftF0`)** operating in the **M33 33-dimensional vocal-tract and glottal dynamics space**. Core 2.3 delivers a major leap in singing stability, articulatory fidelity, voice-quality decoupling, and speaker robustness: **`Tract2Vox-Lite V5.1-Hybrid-TD-FIR`** eliminates `ASP_G` harmonic crosstalk (`9.79 dB → 0.000 dB`) and cuts singing 50 Hz ripple by `2.55 dB` (`RTF 0.038` on CPU); **`Vox2Tract-Lite v23`** lifts blind IPA-213 palatal accuracy (`14.3% → 50.0%`), human EMA (`0.385 → 0.416`) & 10-speaker rtMRI (`0.386 → 0.411`), native larynx height (`r = 0.980`), and slashes `>500 Hz` singing collapse (`13.0% → 0.42%`); **`IPA2Tract-Lite v4.2`** cures `645 Hz` modal breathiness (`ASP_G 0.373 → 0.028`; `440–880 Hz` `0.028–0.030`), unifies three-phase stop/affricate training and inference, and pairs with restored pose-bank subglottal pressures and unified `speechStopTiming` to reach `90.6%` male / `91.1%` female Mandarin 21-initial recall (`tɕ/tʂ/ts 93.7%/90.0%`, 6 aspirated initials `87.0%/91.1%`), `6.9%` English WER, and `0.0%` Japanese CER on a 66-sentence blind benchmark; **`Vox2Align-Lite v2.3`** cuts GTSinger singing boundary MAE (`416.3 → 18.6 ms`), lifts lyric accuracy (`27.7% → 85.7%`) and Japanese `/g/` allophone recognition (`61.3% → 91.9%`), with zero `-36 dB` room-noise false positives and zero Korean `U+0348` leaks; **`Vox2Spk-Lite v3.4`** (11,317 cleaned speakers) cuts 4-stress mean EER (`13.23% → 5.62%`) and inter-speaker cosine by `64%`; and **`Text2Prosody-Lite v3.1`** adds unpunctuated pause prediction (`ZH 78.3% / JA 75.2% / EN 60.8% / KO 43.4%`) and sharpened Japanese long-vowel contrast (`+35.6%`). Together with the unspaced continuous IPA duration fix, `600–3200 Hz` wideband high-F0 synthesis, `< 80 Hz` creak timbre preservation, Fitch-Giedd VTLN & 3-DOF tract warping, full IPA suprasegmentals/diacritics, unified multi-format audio decoding, 21 Historical Chinese schemes & zero-bundled MCPDict access, **v1.2.1 ships with full feature parity across Web (WASM + Web ONNX), Windows Single-File Portable Desktop, and Android Offline Client**.

![VoxFigura Workbench Home](./docs/media/screenshots/01-home.webp)

---

## Overview & Core Highlights

Traditional experimental phonetics and physical vocal synthesis workflows require constant round-trips across separate tools: segmenting TextGrids and measuring formants in Praat, adjusting articulatory sliders in standalone simulators, running neural scripts in external notebooks, and compositing vocal-tract animations with bilingual subtitles in a video editor. VoxFigura unifies the full pipeline through a shared physical control space and a decoupled frontend/engine architecture:

| Dimension | Traditional Fragmented Workflow | VoxFigura v1.2.1 Unified Workbench |
| :--- | :--- | :--- |
| **Timeline & Physical Units** | Tools split audio in floating-point milliseconds; repeated resampling accumulates drift | End-to-end **`48,000 Hz` integer samples** and `[start_smp, end_smp)`; subglottal pressure unified in `Pa` (`0–1600 Pa`), rejecting out-of-range inputs with zero silent clamping |
| **Control Space & Voice Source** | Robotic physical synthesis or narrowband 16 kHz vocoders | Instant A/B audition between **VTL 2.4 (48 kHz 65-section physical vocal tract with Fitch-Giedd VTLN & 3-DOF warping)** and **Tract2Vox-Lite V5.1 (24 kHz wideband Route A+ decoupled Glottis-NSF + 512-D speaker timbre)** |
| **Inversion, Alignment & Prosody** | Heavy WavLM backbones and external MFA setups | On-device **9-slot pure ONNX Runtime stack** (7 self-trained Core 2.3 models + third-party open-source `DPDFNet2` denoiser & `SwiftF0` pitch extractor; `81.46 M` params · `161.58 MiB`), zero PyTorch dependency, offline CPU inference |
| **Phonetics & Dialect Stack** | Dictionaries, tone contours, sandhi rules, and IPA poses scattered across scripts | **381 standard IPA entries** (plus extIPA & VoQS), 10 Mandarin transcription schemes, **21 Historical Chinese schemes (`mc-qieyun-v1`)**, **21,000-character Old Chinese rule generator**, **zero-bundled dual-channel MCPDict access (3,000+ dialect/historical points)**, Korean `ko-mfa-v2`, Cantonese/English/Japanese offline lexicons, IndexedDB offline storage, dedicated Chao tone-letter font stack, PCHIP dual tone canvases, and non-recursive tone sandhi |
| **Research-to-Publication & Trilingual Pipeline** | Figures manually stitched; animations, subtitles, and localized docs fall out of sync | One-click cross-module audio/data relay, built-in **Pronunciation Explorer**, **Phonetic Card Studio** (zero-backend browser PNG/GIF/MP4), **Video Editor** (`V0–V3` + `A1–A12` + dual-line karaoke subtitles), **full `zh-CN` / `en` / `ja` trilingual support**, and **Web / Windows / Android parity** |

---

## Live Demos & 3D Joint Reconstruction

### Interactive Vocal Tract Continuum Demo (Close Front Unrounded `[i]` → Close Back Rounded `[u]`, 5-Step Matrix)

Recorded directly from the live workbench: build a 5-step physiological continuum in **Vocal Tract Continuum**, click any cell to drive the 2D midsagittal contour, `A+B` tongue overlay, `F1–F2` acoustic vowel trajectory, and top changing articulatory parameters in real time, then audition or export a perceptual experiment stimulus bundle.

![Vocal Tract Continuum Live Demo](./docs/media/continuum-neural-demo.gif)

> Full 1600×1000 H.264 MP4 demo video: [view or download continuum-neural-demo.mp4](./docs/media/continuum-neural-demo.mp4)

### Real-Time 3D Transparent Head, Joint Vocal Tract Reconstruction & Tri-View Glottis (Dark Theme)

Powered by in-browser **MediaPipe Face Landmarker (468-point facial mesh)** and **Three.js**, head pose tracking and transparent head deformation run completely locally without uploading camera video, synchronized with on-device 50 Hz **native 33D M33 vocal-tract and glottal inversion + 24 kHz `Tract2Vox-Lite V5.1` sliding-window resynthesis**. Displays the internal 3D vocal tract, top-down laryngoscopic glottis, and Cover–Body coronal mucosal wave simultaneously (`3/4 Transparent`, `Sagittal Tract`, `Front Features`, `Glottis Focus`, `Full Head` views), with hot-swappable reference speaker timbre and phonation presets on both desktop and pure browser runtimes.

![Real-Time 3D Transparent Head and Vocal Tract Reconstruction](./docs/screenshots/12-live-head-3d.png)

---

## Pronunciation Explorer & Interactive User Guide

Available across all platforms (Official Web App, GitHub Pages, Windows Portable Desktop, and Android), the **Pronunciation Explorer** turns local research documents and dictionary entries into interactive phonetic playgrounds:
- **Multi-Format Local Document Reader**: Drag and drop local **PDF** (built-in `pdf.js` extraction with IPA diacritic re-joining, up to 200 pages per load), **Word (`.docx`)**, **Excel (`.xlsx`)** (automatic detection of bare-IPA columns with a one-click IPA Column toggle), **CSV / TSV**, **Markdown**, **HTML**, and plain text, preserving historical reconstruction asterisks such as `*kˤron` from Markdown italic corruption.
- **Built-In English & Chinese Wiktionary / Wikipedia Lookup**: Defaults to English Wiktionary with exact-match entries pinned and highlighted; inline `[IPA]` and `/IPA/` spans automatically become clickable audition buttons (with a reminder that Wiktionary transcriptions are often broad phonemic forms, e.g., `/ɹ/` vs. narrow realizations). Select any unbracketed bare IPA text to convert it into an interactive audition button on the fly (reversible at any time).
- **Docked Articulatory Tweaker & A/B Dual-Sound Comparison View**: Left-click any IPA button to drive the docked 2D/3D vocal tract and audition immediately, with live F0 hand-drawing, per-segment duration dragging, and transposition. Right-click to send any token to the **Dual-Sound Comparison View** for single/dual/overlay comparison, continuous interpolation slider, `0.5×` slow playback, and `H(f)` formant transfer comparison.
- **Live-Computed Interactive User Guide**: Embedded task-oriented scenario cards ("What would you like to do?"), interactive workbench blueprint hotspots, and micro-demos computed live by the local engine or browser WASM pipeline.

| Pronunciation Explorer & Dual-Tract Comparison | Interactive User Guide & Workflow Navigation |
| :---: | :---: |
| ![Pronunciation Explorer Workspace](./docs/media/screenshots/02-explore-zhihu.webp) | ![Interactive User Guide](./docs/media/screenshots/09-guide.webp) |

---

## Nine Core Modules & Interface Previews

VoxFigura organizes **three capability clusters and nine public workspaces**. Audio, TextGrids, 50 Hz trajectories, and vocal-tract poses flow seamlessly between modules or straight into the Phonetic Card Studio.

| Cluster | Module | Capability Summary |
| :--- | :--- | :--- |
| **00 Literature** | **[Pronunciation Explorer](#pronunciation-explorer--interactive-user-guide)** | PDF (200 pp + diacritic joining) / `.docx` / `.xlsx` (IPA column toggle) / MD / HTML & Wiktionary lookup, highlight-to-audition, docked articulatory tweaker, and A/B Dual-Sound Comparison View |
| **01 Speech & Inversion** | **[Speech Synthesis & Acoustic Quad-View](#1-speech-synthesis--real-time-acoustic-quad-view)** | Mixed Mandarin/English/Japanese/Cantonese/Korean/Historical Chinese/Dialect text (with Mandarin erhua auto-synthesis & one-click split), Japanese manual pitch accent, `[IPA]`, `{VoQS}` & `.TextGrid` compilation; auto equal duration & `ʰʰ` strong aspiration; 108D phase + 3rd-order qTA coarticulation (33D M33); Fitch-Giedd VTLN & 3-DOF tract warping; 65-section `A(x)` / `H(f)` / lip cross-section / vowel space; customizable multi-track 48 kHz timeline with Praat-style broadband spectrogram, track visibility/drag reordering, phoneme/audio reversal, clean blank pauses & on-demand WAV export |
| **01 Speech & Inversion** | **[IPA Chart Plus](#2-ipa-chart-plus-381-standard-ipa-entries--recording-library)** | 381 standard IPA symbols (plus extIPA & VoQS tabs); 308 indexed reference entries (276 recordings + 267 hand-refined TextGrids); raised-cosine target-frame refinement; single-item / full-library ZIP export (with glottis video) |
| **01 Speech & Inversion** | **[Vocal Tract Reconstruction](#3-vocal-tract-reconstruction--tri-view-anatomy)** | On-device 50 Hz 33D M33 inversion; 252-symbol narrow IPA guided / **language-agnostic pure-phoneme** / blind alignment; 9-track full parameter inspection; sagittal/laryngoscopic/coronal tri-view; MediaPipe 3D transparent head & native 33D 24 kHz live voice monitor |
| **02 Control & Experiments** | **[Voice Quality Mixer (M33 14D)](#4-voice-quality-mixer-m33-14d-glottal-modulation--dual-speaker-transfer)** | 14 calibrated M33 VoQS presets, 24 kHz time-varying neural modulation & 14D advanced glottal modal; dual-speaker 9-track organ/prosody/512-D timbre SLERP transfer; audio relay source selector & 12 voice-quality acoustic metrics CSV export |
| **02 Control & Experiments** | **[Vocal Tract Continuum](#5-vocal-tract-continuum-perceptual-experiment-stimulus-matrix)** | 1D (`2–51` steps) & 2D (`2–16 × 2–8`) obstruent-protected physiological continua; 5 articulator lock groups; `A+B` overlay & `F1–F2` vowel trajectory; PsychoPy/E-Prime ZIP stimulus package export |
| **02 Control & Experiments** | **[Pronunciation Dictionaries & Dialect Studio](#6-pronunciation-dictionaries--dialect-tone-studio)** | UntPhesoca broad default, IndexedDB offline storage, **21 Historical Chinese schemes + 21,000-char Old Chinese rule generator**, **zero-bundled dual-channel MCPDict (3,000+ dialect/historical points)** + BYOD converters; Chao 5-level PCHIP + Hz dual tone canvases & non-recursive tone sandhi |
| **03 Arrangement & Export** | **[Vocal Arranger](#7-vocal-arranger-5-jianpu-notations-piano-roll--consonant-pre-beat)** | Bidirectional sync across JE, Sparks NMN, jianpu-ly, jianpu-player & Fanqie Jianpu; `《...》` syllable wrapping; **tiered Consonant Pre-Beat Rules** & **non-destructive Checked-Tone Stop Coda Rules**; natural coda timing & stop boundary dragging; Spacebar in-place pause/resume & range playback; live dictionary switching & **missing-character homophone lookup**; Salamander piano & STK waveguide instruments; MIDI/VSQX/SVP I/O |
| **03 Arrangement & Export** | **[Video Editor](#8-video-editor-multi-track-compositing-camera-motion--beat-sync)** | `V0–V3` (up to 8 sub-tracks each) & `A1–A12` (including `A3` accompaniment); **10 color grades** (default Figura Poster + 9 studio grades) × 6 camera moves × 8 easings × 9 transitions; clickable Figura Poster right-margin title & font-size slider (`50%–160%`); local low-frequency beat sync; 1080p MP4/WebM (with skip-missing-audio export; desktop FFmpeg & browser WebCodecs) & SRT/ASS |
| **03 Arrangement & Export** | **[Phonetic Card Studio](#9-phonetic-card-studio-nested-split-pane-layouts--multi-format-export)** | 16 cross-workspace widgets; recursive split-pane tree with 5-zone drag snapping; 6 palettes × 8 styles × 9 fonts; zero-backend browser PNG / GIF / MP4 & desktop FFmpeg export, context audio matching & multi-platform attribution |

---

### 1. Speech Synthesis & Real-Time Acoustic Quad-View

The primary workspace for fine-grained pronunciation teaching and controllable physical-neural speech synthesis:
- **Ergonomic Tri-Column Layout**: Top bar offers direct file opening and an on-demand Corpus Catalog drawer. The upper deck houses a full-height Phoneme Palette (vowels/consonants/diacritics/favorites; `Ctrl`-click copies without editing the track; `/V/` and `/aCa/` quick audition), a 2D/3D Vocal Tract Viewport (with slide-out 19D fine controls, voiced/voiceless toggle, sustained phonation button, assign-to-IPA action, and canonical IPA reset), and a four-panel Acoustic Analysis view expanded by default.
- **Multilingual Mixing, Erhua Prosody & Anatomical Scaling**: Compiles mixed Mandarin, English, Japanese, Cantonese, Korean, **21 Historical Chinese reconstructions**, Sinitic dialect lexicons, and inline `[IPA]` / `{VoQS}` automatically (with Simplified/Traditional compatible scheme tags, **Mandarin erhua auto-synthesis and one-click split toggling**, **auto equal duration and `ʰʰ` strong aspiration**, repository-wide affricate equivalence normalization, dedicated Chao five-level tone-letter font stack, and physiological trill vibration durations for `[r / ʀ / ʙ]`). Japanese supports both sharded offline lexical accent lookup and three manual pitch-accent notations (inline downstep `あ＼め` / `はし↘`, numeric accent class `雨(1)` / `桜(0)`, and mora H/L strings `こころ(LHL)`) fed into `Text2Prosody-Lite`. Physical geometry includes zero-retraining **Fitch-Giedd dual-slope VTLN** (independent pharyngeal vs. oral scaling) and **3-DOF non-uniform tract warping**.
- **Real-Time Acoustic Quad-View**: Renders the **65-section cross-sectional area function `A(x)`** (interactive section scrubber + automatic minimum constriction `Amin` tracker), **vocal-tract transfer function `H(f)`** (distinguishing oral peaks `F`, nasal-coupled poles `P`, and antiresonance zeros `Z`; `5 / 8 kHz` toggle), **96-point coronal cross-section & frontal lip contour** (draggable tongue sides `TS1–TS3` and `lip_width`), and **F1–F2 Acoustic Vowel Space** (dual source: Burg LPC vs. pose `H(f)`, log/linear scales, 10 s trajectory trail).
- **Full-Width Customizable 48 kHz Timeline & Praat-Style Broadband Spectrogram**: Synchronizes Syllables/TextGrid, Phonemes, a synchronized **Praat-style broadband spectrogram** (switchable wide/narrow bandwidth and `5 / 8 / 12 kHz` ceiling), Pose Keyframe Diamonds (420–1200 ms local audition popup), VoQS Phonation (9-channel quick editor + near-fullscreen `1×–6×` modal), and 3rd-order critically damped qTA F0 plus `0–1600 Pa` subglottal pressure hand-drawn envelopes, supporting **per-track visibility/collapse and vertical drag reordering** saved as defaults; includes **phoneme reversal and reversed audio playback**, **clean blank pause segments**, **on-demand WAV export**, and site-wide Spacebar in-place pause/resume with selection-range playback. Loaded recordings support 4-way audition (`Original / DPDFNet Denoised / Edited / Resynthesized`), inline `Reconstruct & Align`, and atomic synchronized cutting.

![Speech Synthesis and Real-Time Acoustic Quad-View](./docs/media/screenshots/03-synthesis.webp)

---

### 2. IPA Chart Plus (381 Standard IPA Entries & Recording Library)

- **Standard IPA Core & Clinical Extensions**: Centered on **381 standard IPA entries** (with dedicated tabs for ICPLA 2025 **extIPA `209` items** and **VoQS `65` voice-quality symbols**), rendered with `PTBIPAPlus` / `Doulos SIL` to eliminate diacritic collision, supporting cross-table search by symbol, bilingual name, alias, or `U+` codepoint.
- **308 Indexed Recordings & Target-Frame Refinement**: Ships `276` verified reference recordings and `267` hand-refined TextGrids, a 16-point vowel quadrilateral, F1–F3 acoustic vs. vocal-tract formant tables, and a `20 ms` Hann `0–6 kHz` spectrogram. Switch between `Scheme Pose`, `Inverted Static`, and `Dynamic Trajectory`, and fine-tune target frames with **raised-cosine delta overlays** before resynthesizing.
- **Safe Derived Schemes & Research ZIP Export**: Factory presets are read-only; fork custom pose schemes in one click and record personal reference audio into IndexedDB. Insert individual poses, diacritics, or VoQS anchors directly into the main timeline, or export single-symbol / full-library research ZIPs (original WAV, TextGrid, resynthesized WAV, 50 Hz trajectory JSON, and optional stroboscopic glottis MP4).

![IPA Chart Plus](./docs/media/screenshots/04-ipa-plus.webp)

---

### 3. Vocal Tract Reconstruction & Tri-View Anatomy

- **Offline Inversion & 252-Symbol Narrow IPA Alignment**: Import `WAV / MP3 / FLAC / OGG / M4A` or record live audio; on CPU alone, `Vox2Tract-Lite` (33D M33 inversion + 65-section area function) and `Vox2Align-Lite v2` (252 narrow-IPA multilingual & singing alignment offering **Text-Guided**, **Blind Auto-Labeling**, and **Language-Agnostic Pure-Phoneme** modes, plus external `.TextGrid` locking) solve jointly. Displays a `0–8 kHz` spectrogram (`1×–12×` zoom, `1 ms / 10 ms` boundary nudge), **9 tracks covering all 33 M33 physical channels**, and synchronized midsagittal, laryngoscopic top-down, and Cover–Body coronal views (stroboscopic / real-frequency).
- **Non-Destructive Cutting, Pose Assignment & On-Demand ASR**: Trim silence, cut selections (`Ctrl+X`), undo up to 8 steps (`Ctrl+Z`), and linearly interpolate playhead 19D poses directly into the IPA pose library. Transcript reference text supports manual entry, user-configured DeepSeek API, or one-click on-demand download of local **`SenseVoice-Small` (int8 ONNX)** into persistent user cache for offline transcription.
- **Native 33D Live Microphone Resynthesis & Downstream Relay**: Runs **native 33D vocal-tract & glottal real-time inversion + 24 kHz `Tract2Vox-Lite V5.1` sliding-window synthesis** on both desktop engine and browser (`0.3–1.2 s` window), driving the 3D transparent head and live voice conversion with zero-interruption speaker/phonation hot-switching, plus one-click relay to Synthesis, Voice Mixer, Vocal Arranger (re-singing real human articulation to new melodies), Video Editor, or Continuum endpoints.

![Vocal Tract Reconstruction and Parameter Trajectories](./docs/media/screenshots/05-reconstruct.webp)

---

### 4. Voice Quality Mixer (M33 14D Glottal Modulation & Dual-Speaker Transfer)

- **Single-Speaker M33 24 kHz Time-Varying Phonation Modulation**: Ships **14 calibrated M33 VoQS presets** (`Modal V`, `Pressed V͈`, `Breathy V̤`, `Whispery Ṿ`, `Whisper W`, `Creaky V̰`, `Creak C`, `Whispery Creaky V̰̣`, `Falsetto F`, `Whispery Falsetto F̣`, `Creaky Falsetto F̰`, `Whispery Creaky Falsetto F̰̣`, `Raised Larynx L̝`, and `Lowered Larynx L̞`) with `0–80 ms` (default `25 ms`) Gaussian anti-click smoothing and `voiced_gate / speech_gate` soft gating to protect voiceless consonants and silence. Clone the steady-state glottal profile of any loaded recording into a reusable preset in one click.
- **14-Dimensional M33 Advanced Glottal Control Modal**: Fine-tune all 14 physical phonation channels grouped by mechanism (`Drive & Larynx: PR / LH`, `Glottal Geometry: XB / XT / CA / LAG`, `Periodic Vibration & Register: RA / SKEW / REG`, `Noise & Perturbation: ASP_G / ASP_TILT / DP / SHIM / FL`) with original steady-state loading, optional F0 coupling, and custom soft-gate ranges.
- **Dual-Speaker Multi-Organ Transfer, Audio Relay & 12 Acoustic Metrics**: Align two speakers via text-free articulatory DTW, forced alignment, or shared TextGrid anchors, then paint independent curves across **9 tracks** (Glottis, F0+PR, Duration/Prosody, Full Vocal Tract, Lips, Velum/Nasality, Larynx Height, Tongue-Jaw, and 512-D Speaker Timbre SLERP) with ghost reference traces. Relay any stage (original, reconstructed, morphed, or dual-mixed) directly to Phonetic Card Studio or downstream workspaces; press `B` to cycle between original, 0% baseline, and output, and inspect/export **12 Iseli-Alwan formant-corrected voice-quality metrics** (`H1*−H2*`, `H1*−A1*/A2*/A3*`, Hillenbrand CPP, Boersma HNR, spectral tilt, etc.) as UTF-8 CSV.

![Voice Quality Mixer M33 24 kHz Interface](./docs/media/screenshots/06-voice-mixer.webp)

![Voice Quality Mixer 14D M33 Advanced Glottal Modal](./docs/screenshots/16-voice-mixer-m33.png)

---

### 5. Vocal Tract Continuum (Perceptual Experiment Stimulus Matrix)

- **1D & 2D Orthogonal Stimulus Matrices**: Build `2–51` step 1D or `2–16 × 2–8` 2D matrices from built-in endpoints, 40+ free phonemes, reconstructed frames, or annotated/denoised recordings, varying mix ratio, `F0`, VoQS phonation, duration, `PR`, and 17D VTL articulatory dimensions.
- **Obstruent Protection & Single-Variable Locking**: Static frame interpolation uses log-area blending and dominant-closure protection across places/manners of articulation so intermediate stops never lose closure; includes 5 articulator lock groups (lips, tongue body, tongue tip, velum/nasality, jaw) and equal-duration endpoint alignment.
- **Joint Analysis & Experiment Package Export**: Tri-panel bottom view shows `A+B / A / B / None` dashed sagittal overlays, standard `F1–F2` vowel trajectories, and the top 6 changing articulatory parameters; exports a **ZIP perceptual stimulus kit** (`.wav` files + `manifest.json` + UTF-8 BOM `acoustic_table.csv`), concatenated sequence WAV, and WebM tract animation.

![Vocal Tract Continuum](./docs/media/screenshots/06b-continuum.webp)

---

### 6. Pronunciation Dictionaries & Dialect Tone Studio

- **Three-Tier Priority & Multilingual Diachronic Lexicons**: Defaults to universal **UntPhesoca broad Mandarin**, supports pinned favorites, single-syllable/connected-speech audition, and **IndexedDB** offline persistence for large custom lexicons. Unifies Personal Dictionaries (highest priority), Built-In Multilingual & Diachronic Lexicons (10 Mandarin standards, English CMUdict, Japanese kana + `ja-accent-v1` pitch-accent shards, Korean 43-phoneme `ko-mfa-v2`, and **21 Historical Chinese schemes `mc-qieyun-v1`** spanning Old Chinese through Early Republican National Pronunciation), and Dialect Dictionaries (`sinitic-dialects-v1` + custom imports). Includes an **Old Chinese Rule Generator** (Wang Li 1985, Li Fang-Kuei 1971, and 6-vowel templates) dynamically deriving ~**21,000 characters** from clean-room rules.
- **Zero-Bundled Dual-Channel MCPDict (`osfans/MCPDict`) & Client-Side BYOD Converters**: For strict copyright and license compliance, **VoxFigura neither bundles, hosts, nor proxies MCPDict or restricted tables such as BS2014**, offering user-local channels instead (restricted tables for personal study only): (1) **On-Demand Single-Point Fetch** (Web & Desktop fetch tiny per-point tables directly from upstream jsDelivr / GitHub raw into local IndexedDB with live IPA validation, unlocking **3,000+ dialect & historical points**); (2) **Local Read-Only Bundle Mount** (Desktop & Android mount user-downloaded `MCPDict.APK` or `mcpdict.db` locally); (3) **Pure Client-Side BYOD Converters** (Historical Chinese auto-detect / BS2014 / Zhengzhang ASCII / Starostin, plus Shupin, Wuhan, Shaodong Xiang, Dapu Hakka, Xinghua Puxian, and single-point MCPDict tables).
- **Dual-Canvas Tone Authoring & Deterministic Tone Sandhi**: Upper canvas edits Chao five-level tone contours (`1–5`) via monotone **PCHIP** interpolation; lower canvas refines `F0 > 0 Hz` in speaker T-value logarithmic space (with live recording fitting). Deterministic single-pass `lexical` → `word_pattern` → `pair` tone sandhi with checked-tone unreleased stops `[◌̚]`.

![Pronunciation Dictionaries and Dialect Tone Studio](./docs/media/screenshots/06c-dictionary.webp)

---

### 7. Vocal Arranger (5 Jianpu Notations, Piano Roll & Consonant Pre-Beat)

- **Five Jianpu Dialects & Live Dictionary Switching**: Bidirectional sync across **JE**, **Sparks NMN**, **jianpu-ly**, **jianpu-player**, and **Fanqie Jianpu (`.jps`)** using `《...》` single-character melisma grouping and `ppp–fff` dynamics mapped to subglottal pressure, with **site-wide Spacebar in-place pause/resume and selection-range playback**, **natural phonetic-class coda timing**, and fixed smooth bidirectional stop/affricate boundary dragging with live width preview. Switch tracks live across Historical Chinese, Sinitic dialects, Korean, or custom lexicons with **missing-character aggregation and one-click homophone lookup**, including a full *Pipa Xing* (`《琵琶行》`) singing demo.
- **Tiered Consonant Pre-Beat Rules, Non-Destructive Checked-Tone Coda Rules & Physical Accompaniment**: Inspired by CHIMERA, **Consonant Pre-Beat** has been upgraded from a checkbox to a **tiered rules panel** — defaulting to voiceless-only pre-beat while supporting configurable per-class rules via quick presets (`Off` / `Voiceless Only` / `Voiceless + Voiced Stops & Affricates` / `All Consonants`) or granular toggles (voiceless plosives, voiceless fricatives, voiced plosives, voiced affricates, voiced fricatives, sonorants, and medials), helping voiced stops and affricates (`b/d/ɡ/dz/dʑ`) land their release onto exact 48 kHz integer beats while keeping following medials and vowel nuclei on-beat. Paired with a **non-destructive Checked-Tone Stop Coda Rules panel** configuring omission before consonants (all / selected classes / homorganic), light-release liaison before vowels (including glottal-onset `ʔ` elision), and phrase-end/pause rules without modifying source dictionary IPA. Accompaniment features **Salamander Grand Piano v3** sampling and **STK digital waveguide instruments** (xiao, dizi, erhu, violin, guzheng, pipa, guitar).
- **Human Articulation Re-Singing & DAW Interoperability**: Route real-speech trajectories from Vocal Tract Reconstruction into the arranger to re-sing natural human articulation on new melodies; bidirectional `.mid` (auto-detecting UTF-8/GB18030/Shift-JIS lyrics), VOCALOID `.vsqx`, Synthesizer V `.svp`, and Praat `.TextGrid` / `.PitchTier` export.

![Vocal Arranger](./docs/media/screenshots/07-arranger.webp)

---

### 8. Video Editor (Multi-Track Compositing, Camera Motion & Beat Sync)

- **Coaxial Multi-Subtrack Composition**: Unified `48,000 Hz` timeline managing `V0` Studio Backdrop (**10 color grades**: default **Figura Poster** + 9 studio grades, plus perspective floor, 6 camera motions, and handheld drift; **Figura Poster** supports direct click-to-edit on the right-margin title and a **`50%–160%` font-size slider**), `V1` 2D/3D real-time vocal tract (auto split-screen for multi-voice arrangements + 6 illustration styles), `V2` character overlays, `V3` soft-edge karaoke dual-line subtitles (text + `0.52×` IPA, with smart IPA sentence merging on the Figura Poster reading layout), and `A1–A12` audio tracks (`A3` accompaniment) with linked editing and text-based splitting.
- **Local Cinema FX & Beat Sync**: Built-in Newton–Raphson cubic-Bezier 8-curve easing, 9 Canvas 2D transitions, vignette/film-grain/bloom post-processing, and 3 montage end-cards. Local `45–160 Hz` low-frequency envelope + least-squares BPM/downbeat detection enables magnetic beat snapping and pulse/flash/shake FX.
- **Identical-Core Master Export**: `1280×720` monitor preview and `1920×1080` MP4 (`H.264 30/60 fps`, supported via both desktop FFmpeg and zero-backend browser WebCodecs) / WebM export share the exact same rendering kernel, with a **skip missing audio clips on export** option (rendered as silence), alongside `48 kHz` master audio (`WAV/FLAC/MP3/M4A`) and multi-track `.srt` / `.ass` subtitles.

![Video Editor](./docs/media/screenshots/08-editor.webp)

---

### 9. Phonetic Card Studio (Nested Split-Pane Layouts & Multi-Format Export)

- **16 Cross-Workbench Widgets**: Aggregate vocal-tract profile, glottis & vocal folds, cross-section & lips, `A(x)`, `H(f)`, vowel space, parameter table, waveform/spectrogram, IPA card, synthesis timeline, reconstruction tracks, voice-mixer envelopes, continuum matrix, dialect tone chart, Jianpu score, and editor tracks with live status badges.
- **Recursive Split-Pane Tree & 5-Zone Snapping**: Drag widgets onto any 24% edge zone to split nested panes, or onto the central 52% zone to swap or insert clean whitespace spacers (dashed guides hidden on export), backed by a 40-step undo stack and persistent layout presets.
- **Three-Format Cross-Platform Export & Custom Attribution**: 6 card palettes × 8 visual styles × 9 font stacks, customizable multi-platform author credit, automatic context audio pairing, and `360–3840 px` resolution control. **PNG** renders offscreen in milliseconds with one-click clipboard copy; **MP4** (`24/30 fps`, optional 48 kHz AAC) and **GIF** (`12/15/20 fps` two-pass palette optimization) support both **zero-backend browser encoding** and desktop FFmpeg packaging (up to 450 frames / 15 s) with direct preview-to-disk saving.

![Phonetic Card Studio](./docs/media/screenshots/14-card-studio.webp)

#### Real Workbench Exports (High-Resolution Static PNG × Animated GIF)

All four samples below were rendered directly by **Phonetic Card Studio** from live synthesis, reference recording analysis, and continuum data:

| `[i]` Close Front Unrounded Vowel · Research Quad Card (1:1 Minimal White PNG) | `[i]` Vocal Tract × Glottal Mucosal Wave × Spectrogram (GIF · 12 fps) |
| :---: | :---: |
| ![Exported Card: Close Front Unrounded Vowel Quad](./docs/media/screenshots/card-demo-ipa-quad.webp) | ![Exported Card: Synchronized Tract and Glottis GIF](./docs/media/card-demo-ipa-animated.gif) |

| Multilingual Mix & VoQS Falsetto/Whisper Timeline (16:9 Blueprint) | Mandarin `算 [swan⁵¹]` → English `swan [swɒn]` Continuum (4:3 Paper Proof) |
| :---: | :---: |
| ![Exported Card: Multilingual Synthesis Blueprint](./docs/media/screenshots/card-demo-synth-blueprint.webp) | ![Exported Card: Vocal Tract Continuum Paper Card](./docs/media/screenshots/card-demo-continuum-paper.webp) |

---

## Syntax Quick Reference & Research Export Matrix

<details>
<summary><strong>Expand: Mixed-Language Text, Japanese Pitch Accent, <code>[IPA]</code> Pauses, <code>{VoQS}</code> Nesting & 5 Jianpu Syntaxes</strong></summary>

### 1. Mixed-Language Synthesis, Japanese Pitch Accent & `[IPA]` / `{VoQS}` Syntax

```text
# Single utterance mixing Mandarin / English / Japanese + manual Japanese pitch accent + inline [IPA] + nested VoQS
今天天气真好。What a gorgeous day! 今日はいい天気ですね。 あ＼め と 桜(0) と こころ(LHL)。 [ˈnɔməl ˈvɔɪs. {F "falsetto" F}. {W ˈwɪspəɹi W}]

# Three manual Japanese pitch-accent notations (accent nucleus resolved before Text2Prosody-Lite duration & F0 prediction)
- Inline downstep  : あ＼め (H↘ L) · はし↘ (L H↘) · はしꜜ (L H↘)
- Numeric accent   : 雨(1) · 橋(2) · 桜(0) · 日本語(0)
- Mora H/L string  : さくら(LHH) · あめ(H↘L) · こころ(LHL)

# [IPA] bracketed segmentation, pause & linking rules
- Regular space, word-internal . (e.g. [ˈnɔ.məl]), and tie bar ‿ -> 0 ms continuous transition
- Contiguous tone strings (e.g. [kʰɛ˥ɕin˥tɕjəʊ˦˩xaʊ˨˩])         -> automatic 0 ms syllable split after tone letters
- Comma , or minor foot boundary |                               -> 180 ms short pause (phraseEnd=true)
- Utterance-final/standalone ., middle dot ·, or major boundary ‖ -> 350 ms long pause (phraseEnd=true)

# VoQS scalar degrees & multi-level nesting (Ball, Esling & Dickson 2018)
- {1V̤ slight breathy 1V̤}  /  {2V̤ moderate (default) 2V̤}  /  {3V̤ 100% breathy 3V̤}
- Nested larynx height & phonation: {L̝ 1V͈ ta˥˥ {2V̰ ta˨˩ 2V̰} 1V͈ L̝}
- Quote orthographic words inside VoQS braces: {F "falsetto" F} · {C "你好" C} · {W "こんにちは" W}
```

### 2. Comparison of Five Jianpu `《...》` Single-Syllable Wrapping Syntaxes

| Notation | Syllable Wrapping & Octave/Duration Syntax | Preserved Native Features |
| :--- | :--- | :--- |
| **JE (Default)** | `《[3]/ [2]/》` · `(5)` low octave · `[1]` high octave · `[[1]]` double high | `/` halve, `.` dot, `-` sustain, `:N` exact beats, inline lyrics `汉《[3]/ [2]/》` |
| **Sparks NMN** | `《(3' 2')》` · `6,` low octave · `1'` high octave | Suffix `'` / `,` octaves, `(...)` beaming groups, `{<...>}` bar attributes |
| **jianpu-ly** | `《q3' q2'》` · `s1` · `d2` · `3[ q1 q2 q3 ]` | `q/s/d/h` duration prefixes, `~` ties, tuplets, `R{...}` repeat blocks |
| **jianpu-player** | `《('3 '2)_》` · `.6` · `[1 3 5]` | Prefix `'` / `.` octaves, `(1 2)_` shared beaming, `[]` chords, `{}` polyphony |
| **Fanqie (`.jps`)** | `Q: 《3'/ 2'/》 5- &ff` | Suffix `'` / `,` octaves, `/` `-` durations, `&p` / `&ff` dynamics, layout skipping |

</details>

<details>
<summary><strong>Expand: Full Cross-Workspace Research Import / Export Artifact Matrix</strong></summary>

| Workspace | Supported Import Formats | Export Formats & Research Payloads |
| :--- | :--- | :--- |
| **Pronunciation Explorer** | `PDF` (up to 200 pp), `.docx`, `.xlsx`, `CSV/TSV`, `MD`, `HTML`, plain text, EN/ZH Wiktionary & Wikipedia | Highlight-to-IPA audition, one-click transfer to Speech Synthesis after F0/duration edits, A/B comparison card, 16:9 card snapshot |
| **Speech Synthesis** | `WAV / MP3 / FLAC / OGG / M4A`, `.TextGrid`, `.vcproj` | `.vcproj`, mix/utterance `WAV / MP3`, Praat `.TextGrid`, `.PitchTier`, `50 Hz` full-frame / equidistant / single-frame CSV |
| **IPA Chart Plus** | Microphone reference recordings (IndexedDB) | Single-entry & full-library research **ZIP** (hand-aligned `WAV`, `.TextGrid`, resynthesized `WAV`, 50 Hz trajectory `JSON`, `manifest.json`, optional stroboscopic glottis `MP4`) |
| **Vocal Tract Reconstruction** | Common audio formats, `.TextGrid`, live microphone stream (33D M33) | Corrected `.TextGrid`, linearly interpolated steady-state pose assignment to IPA library, one-click relay to 5 downstream workspaces |
| **Voice Quality Mixer** | 0.04–15 s dry speech, `.TextGrid`, audio relay sources | Lossless `WAV` (neural 24 kHz / physical 48 kHz), **12 voice-quality metrics UTF-8 BOM CSV**, synchronized trimmed `.TextGrid` |
| **Vocal Tract Continuum** | Presets, free phonemes, reconstructed frames, annotated recordings | **Perceptual stimulus ZIP** (`wav/*.wav` + `manifest.json` + `acoustic_table.csv`), 0.22 s-spaced concatenated `WAV`, single-step `WAV`, WebM animation, parameter `JSON` |
| **Pronunciation Dictionaries** | UTF-8 `CSV / TSV / XLSX / TXT`, dictionary `JSON`, MCPDict on-demand fetch & local `APK / DB` mount, Old Chinese rules | Personal / dialect dictionary `JSON` (`vocalcut.dialect/1`, with 19D pose sets), persistent local IndexedDB |
| **Vocal Arranger** | `.mid / .midi`, VOCALOID `.vsqx`, SynthV `.svp` | `.mid`, `.vsqx`, `.svp`, mix/stem `WAV / MP3`, dry vocal track, `.TextGrid`, `.PitchTier`, `.vcproj` |
| **Video Editor** | Audio/video, images, `.srt / .ass`, `.TextGrid`, `.vcproj / .ptb-duet` | `1920×1080 MP4` (`H.264 30/60 fps`), `WebM`, `48 kHz` master mix (`WAV / FLAC / MP3 / M4A`), multi-track `.srt / .ass` bilingual subtitles |
| **Phonetic Card Studio** | 16 cross-workspace live snapshots & 7 dynamic sources | `360–3840 px` offscreen `PNG` (clipboard ready), `MP4` (`H.264 + AAC`, `<= 450` frames / `15 s`), two-pass palette `GIF` |

</details>

---

## VoxFigura Core 2.3 (M33) On-Device 9-Model Pure ONNX Stack

All neural inference runs exclusively on **local CPU via pure ONNX Runtime** (zero runtime PyTorch dependency), supporting live card hot-plugging, folder batch mounting, and custom `.onnx` drop-ins. Release **v1.2.1** ships **9 pure ONNX model slots** (**81.46 M parameters · 161.58 MiB** total), comprising **7 self-trained core articulatory/acoustic models** (**78.85 M parameters · 151.44 MiB**, six upgraded in Core 2.3) plus **2 third-party open-source frontends** (`DPDFNet2` denoiser and `SwiftF0` pitch extractor, not trained by this project):

> **Third-Party Open-Source Model Notice**: In the table below, **`DPDFNet2`** (denoising frontend, [ceva-ip/DPDFNet](https://github.com/ceva-ip/DPDFNet), Apache-2.0) and **`SwiftF0 0.3.0`** (pitch-tracking frontend, [lars76/swift-f0](https://github.com/lars76/swift-f0), MIT) are integrated **third-party open-source models, not self-trained by VoxFigura**. Full license notices are documented in [THIRD_PARTY.md](./THIRD_PARTY.md).

| Slot | Core 2.3 (M33) Model | Provenance & Architecture | Params | Size (ONNX) | Role & Measured Benchmarks |
| :--- | :--- | :--- | ---: | ---: | :--- |
| `Vox2Tract-Lite` | **Vox2Tract-Lite v23 XL (M33)** | Self-trained · Zero-WavLM distilled 33D inverter | 12.04 M | 23.17 MiB | 16 kHz speech → 50 Hz 33D M33 trajectory (`TRX/TRY`, `LH`) & 65-tube area; IPA-213 palatal `14.3% → 50.0%` · 8-place mean `78.9%` (`velar 90.0%`, `uvular 92.9%`) · EMA `0.385 → 0.416` · 10-spk rtMRI `0.386 → 0.411` · `>500 Hz` singing collapse `13.0% → 0.42%` · native `LH r = 0.980` · 3 s CPU `24.1 ms` |
| `Vox2Align-Lite v2` | **Vox2Align-Lite v2.3 (252 IPA)** | Self-trained · 10L Conformer 252 narrow-IPA router | 19.29 M | 37.07 MiB | 252-symbol narrow-IPA speech & singing alignment; TIMIT MAE `8.01 ms` · Mandarin `8.83 ms` · GTSinger singing MAE `416.3 → 18.6 ms` & frame acc `27.7% → 85.7%` · VocalSet `440–880 Hz` `60%–69%` · JA `/g/` allophone `61.3% → 91.9%` · `-36 dB` room-noise FP `0.00%` · Korean zero `U+0348` · 3 s CPU `34.3 ms` |
| `Tract2Vox-Lite` | **Tract2Vox-Lite V5.1-Hybrid-TD-FIR 24k** | Self-trained · Route A+ decoupled Vocos + causal min-phase FIR vocoder | 23.93 M | 45.84 MiB | 33D tract/glottis + 512-D speaker + time-domain min-phase FIR (`fir_len=384`) → 24 kHz wideband speech; `ASP_G` harmonic bleed `9.79 dB → 0.000 dB` · singing 50 Hz ripple `-2.55 dB` (`8.01 → 5.46 dB`) · 5-demo `PESQ 1.860` / `WavLM-L24 0.887` · 3 s E2E CPU `113.0 ms` (`RTF 0.038`) |
| `Vox2Spk-Lite` | **Vox2Spk-v3.4** | Self-trained · Phonation- & channel-invariant ECAPA-TDNN (11,317 spks) | 4.60 M | 8.79 MiB | 512-D speaker embedding invariant across phonations, noise/reverb, and DPDFNet; `EER 2.40%` · 4-stress mean EER `13.23% → 5.62%` (reverb `-68%`) · `diff_spk_cos 0.180 → 0.064` (`-64%`) · creak `S020 0.560 → 0.846` · `DPDF EER 0.00%` · 3 s CPU `2.8 ms` |
| `IPA2Tract-Lite` | **IPA2Tract-Lite v4.2 (M33)** | Self-trained · 108D 3-phase + 3rd-order qTA + Conformer | 11.11 M | 21.35 MiB | 32D narrow-IPA features + unified 3-phase stop/affricate events + 252-pose bank + 12 trill anchors → 33D trajectory; `val MAE33 0.0621` · `645 Hz` modal `ASP_G 0.373 → 0.028` (`440–880 Hz` `0.028–0.030`, `RA 0.90`) · 6-stop VCV blind mean `87.0%` · 66-sent E2E ZH 21-initial `90.6%` M / `91.1%` F (`tɕ/tʂ/ts 93.7%/90.0%`, 6-asp `87.0%/91.1%`, EN WER `6.9%`, JA CER `0.0%`) · post-nasal jump `0.272` · 3 s CPU `20.6 ms` |
| `Text2Prosody-Lite` | **Text2Prosody-Lite v3.1** | Self-trained · 8-language Conformer prosody predictor | 6.37 M | 12.31 MiB | Duration, relative semitone F0 & natural pauses for ZH/EN/JA/KO/AR/FA/narrow `[IPA]`; unpunctuated pause F1 ZH `78.3%` / EN `60.8%` / JA `75.2%` / KO `43.4%` · JA `ここ/こうこう` contrast `+7.9% → +35.6%` (`2.01×` vs GT `1.99×`) · KO AP F0 diff `0.447 st` · 40-phone CPU `4.3 ms` |
| `Tract2Area-Proxy` | **Tract2Area-Proxy v2** (frozen) | Self-trained · Million-pose 20D→6+50-tube physics proxy | 1.51 M | 2.91 MiB | Differentiable 20D vocal tract → 6-region minimum area & 50-tube physics guard; `6-region R² = 0.99805` · constriction `MAE 0.00975 cm²` (sub-mm² accuracy) |
| `DPDFNet` | **DPDFNet2 48 kHz HR** (3rd-party OSS) | Third-party open source ([ceva-ip/DPDFNet](https://github.com/ceva-ip/DPDFNet), Apache-2.0) | 2.58 M | 10.01 MiB | 48 kHz wideband recording denoising preserving high-frequency fricatives and plosive bursts |
| `SwiftF0` | **SwiftF0 0.3.0** (3rd-party OSS) | Third-party open source ([lars76/swift-f0](https://github.com/lars76/swift-f0), MIT) | 0.03 M | 0.13 MiB | 50 Hz pitch-tracking frontend paired with WideF0 LP residual extension covering `20–1200 Hz` |

### Hot-Pluggable 9-Model Matrix, Interactive Architecture Diagrams & Benchmarks

Includes a built-in **Technical Report** view (5 interactive SVG architecture diagrams, per-dimension PCC, 50-sentence offline Whisper Large-v3-Turbo ASR intelligibility gates, Text2Prosody accuracy, and USC-TIMIT human EMA blind-test radar charts) plus a live **9-Model ONNX Hot-Plug Matrix** in Settings:

![On-Device Lightweight 9-Model ONNX Matrix](./docs/media/screenshots/10-settings-models.webp)

![M33 Core 2.3 Neural Architectures and Scale Comparison](./docs/media/screenshots/08-model-report.webp)

<details>
<summary><strong>Expand: M33 33-Dimensional Physical Control Space & 14D Voice Mixer Contract</strong></summary>

- **20D Native R21 Vocal-Tract Parameters (`0..19`)**: `HX` (hyoid x `0..1`), `HY` (hyoid y `-6.0..-3.5 cm`), `JX` / `JA` (jaw protrusion `-0.5..0 cm` & opening `-7..0°`), `LP` / `LD` (lip protrusion `-1..1` & distance `-2..4 cm`), `VS` / `VO` (velum shape `0..1` & velopharyngeal opening `-0.1..1.5`), `TCX` / `TCY` (tongue body x/y), `TTX` / `TTY` (tongue tip x/y), `TBX` / `TBY` (tongue blade x/y), `TS1` / `TS2` / `TS3` (three tongue-side elevations), **`TRX` / `TRY` (independent tongue root x `-4..2 cm` & y `-6..0 cm`)**, **`LH` (independent larynx height `-1..1 cm`)**.
- **13D Native G2019 Glottal & Source Dynamics (`20..32`)**: `PR` (subglottal pressure, unified as `0–1600 Pa` in workbench, converted `dPa = Pa × 10` strictly at the native engine boundary), `XB` / `XT` (lower/upper vocal-fold rest displacement `-0.05..0.30 cm`), `CA` (chink area `-0.25..0.25 cm²`), `LAG` (mucosal-wave phase lag `0..3.1415 rad`), `RA` (periodic vibration amplitude `-1..1`, `<= 0` voiceless/whisper), `FL` (low-frequency flutter `0–100%`), **`DP` (regular double pulsing `0..1`, subharmonic creak)**, **`SKEW` (glottal closing skew `-0.5..0.5`)**, **`REG` (register thickness `0..1`, chest to falsetto)**, **`ASP_G` (independent aspiration turbulence `0..1`)**, **`ASP_TILT` (aspiration spectral tilt `-1..1`)**, `SHIM` (orthogonal random amplitude shimmer `0–100%`).
- **14D Voice Quality Mixer Control Vector**: Combines the 13 glottal dimensions (`20..32`) with independent larynx height `LH` (`19`), paired with wideband `F0` (`WideF0` analysis `20–1200 Hz`; v1.0.1 neural vocoder extension up to `3200 Hz` and `< 80 Hz` creak timbre preservation; VTL 2.4 physical glottis preserves its native `40–600 Hz` hardware bounds).
- **Frame Rates & Sample Grid**: `50 Hz` analysis & neural control (`20 ms` hop); `200 Hz` physical tract stepping (`5 ms` = `240` samples @ 48 kHz); M33 neural vocoder outputs `24 kHz` aligned cleanly to the `48,000 Hz` integer timeline.

</details>

### Six Scientific Transparency & Rigor Guarantees

1. Control pitch (`F0_ctl`) and measured output audio F0 are always labeled separately and never conflated.
2. Vocal-tract transfer function `H(f)` pole frequencies and output audio LPC/Burg formants are always labeled separately.
3. Reconstructed vocal-tract trajectories are anatomically bounded model estimates, not ground-truth EMA or rtMRI measurements.
4. 60 fps visual interpolation frames are strictly distinguished from native 50 Hz / 200 Hz solver control frames.
5. VTL 2.4 physical-tube synthesis and `Tract2Vox-Lite` neural vocoder outputs always retain explicit provenance tags.
6. Local segment audition re-initializes residual vocal-tract states and is distinguished from full-utterance continuous rendering.

### Core 2.3 (M33) Benchmark Gains & Transparent Limitations

- **Full-Stack Acceptance (`G1–G10` 10/10 Pass + 51/51 Dual-End Collapse QA)**:
  - **Singing & High-F0 Stability**: `Vox2Tract-Lite v23` cuts `>500 Hz` blind singing glottal collapse (`13.0% → 0.42%`); `IPA2Tract-Lite v4.2` eliminates `645 Hz` modal breathiness (`ASP_G 0.373 → 0.028`; `440–880 Hz` `0.028–0.030`, `RA 0.90`); `Tract2Vox-Lite V5.1` removes `ASP_G` harmonic crosstalk (`9.79 → 0.000 dB`) and lowers singing 50 Hz ripple by `2.55 dB` (`8.01 → 5.46 dB`); `Vox2Align-Lite v2.3` cuts GTSinger boundary MAE (`416.3 → 18.6 ms`) and boosts lyric frame accuracy (`27.7% → 85.7%`) plus `440–880 Hz` vowel accuracy (`60%–69%`).
  - **Articulatory, Acoustic & Prosodic Fidelity**: Blind IPA-213 palatal place accuracy triples (`14.3% → 50.0%`, 8-place mean `78.9%`), USC-TIMIT EMA improves (`0.385 → 0.416`), 10-speaker rtMRI improves (`0.386 → 0.411`), native `LH r` reaches `0.980`, and `IPA2Tract-Lite v4.2` paired with three-phase stop/affricate timing and restored pose-bank pressures achieves `90.6%` male / `91.1%` female Mandarin 21-initial recall (`tɕ/tʂ/ts 93.7%/90.0%`, 6 aspirated initials `87.0%/91.1%`), `6.9%` English WER, and `0.0%` Japanese CER on a 66-sentence blind benchmark (`51/51` dual-end geometry/audio QA pass, zero clipping, zero voiceless voicing leak); `Vox2Align-Lite v2.3` lifts Japanese `/g/` allophone detection (`61.3% → 91.9%`) with zero `-36 dB` noise false positives and zero Korean `U+0348` leaks; `Vox2Spk-Lite v3.4` slashes 4-stress mean EER (`13.23% → 5.62%`) and inter-speaker cosine by `64%`; `Text2Prosody-Lite v3.1` delivers unpunctuated pause F1 (`ZH 78.3% / JA 75.2% / EN 60.8% / KO 43.4%`) and `+35.6%` Japanese long-vowel separation. Pure CPU 3 s audio inversion runs in `24.1 ms` and end-to-end resynthesis in `113.0 ms` (`RTF 0.038`).
- **Transparent Limitations & Scope**: Synthesis and inversion cover pulmonic egressive airflow only (non-pulmonic clicks and implosives remain at the symbol/metadata layer); voiced velar stops in rounded back-vowel contexts (`[oɡo / uɡu]`) and isolated palatal `[ca]` remain harder than alveolar/labial stops; real-speech EGG VoQS level-normalized spectral shape error improved (`11.86 → 11.56 dB`), while unnormalized raw LSD (`18.68 dB`) reflects stronger restored `4–12 kHz` air energy versus quiet `-38..-42 dBFS` archival recordings; `600–3200 Hz` high-F0 synthesis and `< 80 Hz` creak remain probe-envelope physical extrapolations, and current validation relies on objective acoustic and physiological benchmarks rather than large-scale external human MOS panels.

---

## Appearance System, Trilingual Experience & AI-Assisted Workflow

### Surface Material System: 8 Styles × 12 Backdrops × 30 Palettes × Light/Dark Modes

Built entirely on CSS design tokens and custom surface textures (`surface-art`), seamlessly switching across **Soft Neumorphism (default), Soft Clay, Liquid Glass, Minimal Instrument, Material 3, Swiss Grid, Bauhaus, and Soft Brutal**, paired with **5 serene procedural backdrops + 7 day/night mist wallpapers**, **30 color palettes**, 7 CJK / 7 Latin typography stacks, a dedicated Chao five-level tone-letter font stack, custom app icons (dynamically synced to the Tauri Windows taskbar icon), and 5 light + 5 dark saved presets.

![Settings Appearance and Typography (8 Surface Styles and 30 Palettes)](./docs/media/screenshots/15-appearance-skins.webp)

### End-to-End Trilingual Support (`zh-CN` / `en` / `ja`)

The official website, Credits & References page, GitHub documentation, standalone 2D/3D vocal-tract viewport, and Web / Windows desktop workbench ship with synchronized **Simplified Chinese (`zh-CN`), English (`en`), and Japanese (`ja`)** localization grounded in the authoritative phonetics glossary [docs/i18n-glossary.md](./docs/i18n-glossary.md) (aligned with the *Handbook of the IPA*, VoQS, and the Phonetic Society of Japan). Locale preferences persist seamlessly across website and app via `localStorage` and `?lang=zh|en|ja`, guarded continuously by `npm run check:i18n`.

### Built-In AI Assistant (BYOK & Hosted CN Mirror)

Open the right-hand **AI Assistant** drawer (`Alt + /`) with your own API key (BYOK, stored locally with transparent proxying — keys are never written to git or logs); the CN official web mirror also offers a zero-config rate-limited DeepSeek assistant. Structured tool calls execute over the **RFC 6902** bidirectional JSON Patch command bus to edit phonemes, adjust timelines, run `compile_score` Jianpu arrangement, and manipulate editor tracks — every step fully reversible via single-step undo.

---

## Architecture & Module Documentation Index

VoxFigura follows a **Headless-First (zero UI coupling)** layered architecture so its acoustic kernel, multilingual G2P, and 2D/3D vocal-tract viewport can be reused independently while one codebase serves **Local Desktop Engine**, **Static Browser WebAssembly**, and **Android Offline** targets:

```mermaid
flowchart TD
  subgraph FE["Frontend (Vue 3 + TypeScript + Three.js + ECharts)"]
    UI["Pronunciation Explorer / 9 Workspaces / Settings / Technical Report / Card Studio"]
    Store["48 kHz Project State & Command Bus (workbench.ts / studio-media.ts)"]
    Client["Typed Model Adapters (VocalEngineTransport / M27Adapter)"]
    WasmRT["Browser Worker Runtime (ONNX Runtime Web + VTL WASM)"]
  end

  subgraph Proxy["Node Proxy (server/proxy.mjs + portable.mjs + *-encoding.mjs)"]
    GuardProxy["64 MiB Limit + Loopback Host/Origin/CSRF Guard + Token Injection + FFmpeg Encoding"]
  end

  subgraph Py["Python Engine (engine/, Dev 8765 / Portable Dynamic Port)"]
    Validator["Unified Unit & Out-of-Range Guard (engine/validation.py)"]
    VtlPool["VTL 2.4 Scoped Lease Pool (engine/dense_channel.py)"]
    OnnxPool["Pure ONNX Runtime M33 Hot-Plug Manager (9 Core Slots)"]
  end

  UI --> Store --> Client
  Client -->|Desktop / Local Dev| GuardProxy --> Validator
  Client -->|Static Web App| WasmRT
  Validator --> VtlPool
  Validator --> OnnxPool
```

<details>
<summary><strong>Expand: Repository Layout & Core Standalone Packages</strong></summary>

```text
VoxFigura/
├── src/                         # Vue 3 + TypeScript workbench UI, state & trilingual i18n
│   ├── assets/surface-art/      # Dedicated material textures for all 8 surface styles
│   ├── components/              # Research modules, 14D M33 glottal modal, studio, card studio, AI assistant
│   ├── data/                    # 33D/27D & 32D IPA contracts, browser workers, 149 GB/T 7714 credits
│   ├── editions/                # Unified open-source edition entry (@vocalcut/edition: public)
│   ├── i18n/                    # zh-CN / en / ja workbench locale catalogs & runtime switcher
│   ├── styles/                  # CSS token source of truth, 8 skins, 30 palettes, themes & wallpapers
│   └── views/                   # Home, Pronunciation Explorer, About, User Guide, Technical Report, Settings
├── packages/
│   ├── core-ts/                 # @vocalcut/core: 48 kHz integer samples, qTA, pre-beat, VoQS, TextGrid, RFC 6902
│   ├── g2p-ts/                  # @vocalcut/g2p: 10 Mandarin schemes, 21 Historical Chinese (mc-qieyun-v1), dialects (sinitic-dialects-v1), Korean (ko-mfa-v2), CMUdict, JA accent & 5 Jianpu DSLs
│   ├── vocal-tract-view/        # Zero-framework 2D/3D vocal-tract viewport package (mountVocalTract + demo.html + trilingual labels)
│   └── model-adapters/          # @vocalcut/model-adapters: VocalEngineTransport & M27Adapter
├── server/                      # Node proxy (auth, timeout tiers, FFmpeg card/studio encoding, portable entry)
├── engine/                      # Python local physics & ONNX server (VTL 2.4 + M33 24 kHz 9-model hot-plug)
├── src-tauri/                   # Tauri 2 (WebView2) Windows x64 single-file desktop shell (Job Object cleanup)
├── website/                     # Trilingual official landing site, Credits page, media & Li Sao showcase
├── public/                      # Static assets (PTBIPAPlus/Doulos SIL/Chao tone fonts, JD2 assets, lexicons, MediaPipe WASM)
├── scripts/                     # Engine launcher, i18n & publish-guard gates, lexicon builders & portable EXE packager
└── docs/                        # Architecture, coding standards, i18n glossary, parity specs, packaging & screenshots
```

</details>

Explore standalone developer READMEs and engineering specifications:

### Standalone Module READMEs
- [packages/core-ts/README.md](./packages/core-ts/README.md) — `@vocalcut/core`: 48 kHz integer samples, qTA, pre-beat scheduling, `retime()`, and RFC 6902 command bus
- [packages/g2p-ts/README.md](./packages/g2p-ts/README.md) — `@vocalcut/g2p`: 10 Mandarin schemes, 21 Historical Chinese schemes (`mc-qieyun-v1`), Sinitic dialects (`sinitic-dialects-v1`), CMUdict, Korean `ko-mfa-v2`, Japanese pitch-accent `ja-accent-v1`, Cantonese, Spanish & Jianpu parsers
- [packages/vocal-tract-view/README.md](./packages/vocal-tract-view/README.md) — `@vocalcut/vocal-tract-view`: zero-framework 2D/3D vocal-tract viewport (`demo.html`, `manifest.json` & trilingual labels)
- [packages/model-adapters/README.md](./packages/model-adapters/README.md) — `@vocalcut/model-adapters`: `VocalEngineTransport` & `M27Adapter` dual-mode transports and range guards
- [engine/README.md](./engine/README.md) — Python 3.11 local VTL 2.4 + VoxFigura Core 2.3 (M33 · V5.1-Hybrid-TD-FIR 24 kHz) 9-slot ONNX inference server
- [server/README.md](./server/README.md) — Node.js proxy, FFmpeg encoding, portable server & hosted AI relay (`hosted-ai.mjs`)
- [src-tauri/README.md](./src-tauri/README.md) — Tauri 2 (WebView2) Windows x64 single-file self-extracting desktop launcher
- [scripts/README.md](./scripts/README.md) — Open-source build, trilingual i18n verification, publish guard, web model lock & portable EXE packaging scripts

### Engineering Guides, Contributing & Compliance
- Contributor Guide & Trilingual Glossary: [CONTRIBUTING.md](./CONTRIBUTING.md) · [docs/i18n-glossary.md](./docs/i18n-glossary.md)
- Architecture & Contracts: [docs/ARCHITECTURE.md](./docs/ARCHITECTURE.md) · [docs/CODING_STANDARDS.md](./docs/CODING_STANDARDS.md) · [docs/MODEL_INTERFACE_SPEC.md](./docs/MODEL_INTERFACE_SPEC.md)
- Browser/Desktop Parity & Reproducibility: [docs/browser-desktop-parity.md](./docs/browser-desktop-parity.md) · [docs/OPEN_SOURCE_REPRODUCIBILITY_GUIDE.md](./docs/OPEN_SOURCE_REPRODUCIBILITY_GUIDE.md)
- Windows Single-File Packaging Spec: [docs/PACKAGING_WINDOWS.md](./docs/PACKAGING_WINDOWS.md)
- Open-Source Attribution & Disclosure: [DISCLOSURE.md](./DISCLOSURE.md) · [THIRD_PARTY.md](./THIRD_PARTY.md)

---

## Quick Start & Multi-Platform Deployment

### Option 1: Windows x64 Single-File Portable Desktop App (v1.2.1)

Built on **Tauri 2 (WebView2) + embedded Python 3.11 + Node + 7zr LZMA2**. Double-click the single `.exe` to launch directly into a standalone desktop window (auto-extracts into `%LOCALAPPDATA%/VoxFigura/Portable`, hides backend consoles, switches seamlessly between `zh-CN` / `en` / `ja`, dynamically syncs taskbar icon to your active palette, and cleans up all child proxy/engine processes via Windows Job Object `KILL_ON_JOB_CLOSE` on exit). Bundles VTL 2.4, all 9 Core 2.3 (M33) pure ONNX models (`81.46 M / 161.58 MiB`), the complete reference audio library, FFmpeg encoding, local read-only MCPDict `APK / DB` mounting, and one-click on-demand `SenseVoice-Small` offline ASR download.

- **Direct Download (v1.2.1)**: [Official High-Speed Mirror](https://www.phonetictoolbox.com/voxfigura/downloads/VoxFigura-public-1.2.1-win-x64-cpu-api-local.exe) · [GitHub Releases](https://github.com/Nephelium/VoxFigura/releases)
- **Integrity Verification**: Published alongside the release binary in GitHub Releases (`.exe.sha256`).

Build from source (requires Rust / MSVC toolchain and locked inputs in `scripts/portable/inputs.lock.json`):

```bash
npm run portable:public
```

### Option 2: Android Offline Client (v1.2.1)

Native mobile & tablet package (Android 8.0+, ARM64 / x86_64) synchronized with **v1.2.1 (Core 2.3 M33)**: the Offline Full build bundles all 9 Core 2.3 neural models (`81.46 M / 161.58 MiB`), full IPA suprasegmentals/diacritics and multi-format audio decoding, 21 Historical Chinese schemes, Kotlin Float64 200 Hz visual vocal-tract retargeting, multi-voice Figura Chorus poster, Android native MediaCodec (`H.264` hardware acceleration + `AAC-LC`) Fast-Start 1080p MP4 video & animated card + M4A export, durable lexicon backup, embedded FTS5 native SQLite, native C++ VTL 2.4 geometry engine, portrait/landscape/tablet layouts, wake-lock during long exports, and built-in auto-updates:

- **Direct Download (v1.2.1)**: [Offline Full APK](https://www.phonetictoolbox.com/voxfigura/downloads/VoxFigura-android-1.2.1-offlineFull-release.apk) · [Lite On-Demand APK](https://www.phonetictoolbox.com/voxfigura/downloads/VoxFigura-android-1.2.1-lite-release.apk) · [Nephelium/VoxFigura-Android Releases](https://github.com/Nephelium/VoxFigura-Android/releases)

### Option 3: Local Full-Stack Development from Source

**Prerequisites**:
- **Node.js** `>= 20` (22 LTS or 24 recommended)
- **Python** `3.11` (for the local physics & ONNX engine: `numpy`, `scipy`, `onnxruntime`, `soundfile`, `pillow`)
- **Optional Native / Model Assets**: Per repository open-source boundaries, large `.onnx` weights, VTL `.dll` native binaries, and personal reference audio are not committed directly to Git; place them under `engine/model_bundle/` and `engine/vtl_native/native/`, or hot-mount them at runtime via **Settings → Acoustic Engine & Models → Load Folder / Swap Model**.

```bash
# 1. Clone the repository and install frontend dependencies
git clone https://github.com/Nephelium/VoxFigura.git
cd VoxFigura
npm install

# 2. Start the Python local physics & ONNX inference engine (port 8765)
npm run engine

# 3. In a second terminal, start the Node.js local proxy (port 3001)
npm run server

# 4. In a third terminal, start the Vite frontend dev server (default http://127.0.0.1:5173/)
npm run dev
```

To run the pure-browser WebAssembly/Web ONNX edition without starting Python or Node, skip steps 2–3 and run `npm run dev:web`.

### Common Build & Verification Commands

```bash
# Full TypeScript check, Vitest unit tests, trilingual parity & publish-guard checks
npm run typecheck
npm test
npm run check:i18n
npm run check:publish-guard

# Pure-browser local preview (no Node proxy or Python engine required)
npm run dev:web

# Build static web edition for official website & GitHub Pages (outputs dist-public/)
npm run build

# Build engine-backed static frontend for self-hosted deployments (outputs dist-public-engine/)
npm run build:engine

# Python engine unit tests
python -B -m unittest discover -s engine/tests
```

### Local Full-Model Static Web Preview

If you already have the model registry, frozen weights, reference library, and desktop Python engine environment configured locally, prepare derived browser assets and verify pure-browser inference with PowerShell (end users need no Python):

```powershell
python -B -X utf8 scripts/prepare-browser-measurements.py
python -B -X utf8 scripts/prepare-browser-ipa-reference.py
$env:VITE_BASE_URL='/VoxFigura/'
npm run build:web:local
npx vite preview --mode web-local --host 127.0.0.1 --port 4327 --strictPort
```

Open `http://127.0.0.1:4327/VoxFigura/`. When self-hosting the static build, set `Cross-Origin-Opener-Policy: same-origin` and `Cross-Origin-Embedder-Policy: credentialless` headers to enable multi-threaded WASM (GitHub Pages automatically activates multi-threading via a same-origin Service Worker on first load, gracefully falling back to single-threaded execution if cross-origin isolation is unavailable). Generated files under `.cache/web-local/` stay strictly local.

### Option 4: Multi-Platform Deployment Comparison

Because the frontend (Vue 3 + Three.js + ECharts + MediaPipe WASM + ONNX Runtime Web) is decoupled from the backend engine, VoxFigura deploys identically across cloud static hosting (`.github/workflows/pages.yml` + `VITE_BASE_URL`), desktop portable bundles, and Android:

| Deployment Target | Engine & Runtime | Key Capabilities | Access |
| :--- | :--- | :--- | :--- |
| **Official Website & CN Live Mirror** | **Static Web Edition** (Pyodide VTL 2.4 WASM + 9-slot Core 2.3 M33 24 kHz Web ONNX) + zero-config rate-limited hosted AI + trilingual website & Credits page | Direct access to Pronunciation Explorer (PDF/Word/Excel/Wiktionary), on-demand MCPDict & 21k-char Old Chinese rule generator, 24 kHz streaming synthesis (`600–3200 Hz` & `< 80 Hz`), 33D inversion, IPA Chart Plus, Continuum, Vocal Arranger & zero-backend browser PNG / GIF / MP4 card & video export | [Official Site](https://www.phonetictoolbox.com/voxfigura/) · [Live App (CN)](https://www.phonetictoolbox.com/voxfigura/app/) · [Credits & References](https://www.phonetictoolbox.com/voxfigura/credits/) |
| **GitHub Pages Global Mirror** | **Identical Static Web Edition** (CI-gated via `check:i18n` in `.github/workflows/pages.yml`, deploying `website/` + `npm run build` at `VITE_BASE_URL=/VoxFigura/app/`) | Full parity with the CN web mirror including trilingual static routes (`/en/`, `/ja/`, `/credits/`); auto-enables multi-threaded WASM & IndexedDB caching on first visit | [GitHub Pages Site](https://nephelium.github.io/VoxFigura/) · [GitHub Pages App](https://nephelium.github.io/VoxFigura/app/) · [Credits & References](https://nephelium.github.io/VoxFigura/credits/) |
| **Windows Single-File Desktop (v1.2.1)** | **Full On-Device Engine** (Tauri 2 WebView2 + Job Object + Node + Python 3.11 + **Core 2.3 M33 24 kHz 9-Model ONNX** + FFmpeg) | 100% full capability: 24 kHz V5.1-Hybrid-TD-FIR synthesis, 252-symbol narrow & singing alignment, 14D VoQS Mixer, local MCPDict `APK / DB` mount, on-demand `SenseVoice-Small` ASR, 1080p MP4/GIF/FLAC export | [Download EXE](https://www.phonetictoolbox.com/voxfigura/downloads/VoxFigura-public-1.2.1-win-x64-cpu-api-local.exe) · `npm run portable:public` |
| **Android Offline Client (v1.2.1)** | **Native Mobile Offline Client** (Android 8.0+ · ARM64 / x86_64 · all 9 Core 2.3 models + MediaCodec H.264/AAC MP4 + FTS5 SQLite + native C++ VTL 2.4) | Full Core 2.3 offline inference & 200 Hz visual tract retargeting, IPA suprasegmentals & 21 historical schemes, durable lexicon backup, hardware 1080p MP4/M4A export & auto-update | [Offline Full APK](https://www.phonetictoolbox.com/voxfigura/downloads/VoxFigura-android-1.2.1-offlineFull-release.apk) · [Android Releases](https://github.com/Nephelium/VoxFigura-Android/releases) |
| **Linux / Self-Hosted Source** | Vue 3 Frontend + Node Proxy + Python ONNX Engine | Ideal for university phonetics labs and teaching workstations | [server/README.md](./server/README.md) · [engine/README.md](./engine/README.md) |

---

## Sister Ecosystem: PhoneticToolbox v3

**PhoneticToolbox** is a companion desktop experimental phonetics platform by the same author (Vue 3 + PyQt6 / Qt WebEngine, GPL-3.0-or-later) integrating 19 core laboratory tools including recording acquisition, EGG electroglottography, Klatt synthesis, batch acoustic extraction, MFA forced alignment, paper reading, and Sinitic dialect mapping. VoxFigura shares its IPA Chart Plus catalog, multilingual transcription schemes, 2D/3D vocal-tract viewport, and `PTBIPAPlus` font.

- Official Website: https://www.phonetictoolbox.com/
- Open-Source Repository: https://github.com/Nephelium/PhoneticToolbox

---

## Open-Source Licensing & Academic Acknowledgments

- **Core Workbench & Standalone Packages**: Licensed under [GPL-3.0-or-later](./LICENSE).
- **Phonetic & Interface Fonts**: `PTBIPAPlus`, `Doulos SIL`, `Noto Sans/Serif SC`, `Inter`, `Lora`, and `JetBrains Mono` are distributed under SIL OFL 1.1 with their original license texts preserved.
- **Upstream Research & Open-Source Acknowledgments**: Built upon **VocalTractLab 2.4** (Peter Birkholz et al.), **PhoneticToolbox v3** (Liwen Jing), Ball / Esling / Dickson (2018) **VoQS**, Prom-on et al. (2009) **qTA**, Praat / Parselmouth, CHIMERA, SwiftF0, DPDFNet2, MediaPipe, SenseVoice-Small, `pdf.js`, Three.js, Apache ECharts, Salamander Grand Piano v3, STK, CMUdict, Open JTalk / NAIST-JDIC, Rime Cantonese, and Unicode Unihan, with zero-bundled user-local bridge compatibility for **[MCPDict (`osfans/MCPDict`)](https://github.com/osfans/MCPDict)** (the repository bundles and hosts zero MCPDict tables). The workbench includes **149** searchable, one-click copyable GB/T 7714 academic references and open-source attributions, also published online on the official **Credits & References** page ([Official CN Mirror](https://www.phonetictoolbox.com/voxfigura/credits/) · [GitHub Pages Mirror](https://nephelium.github.io/VoxFigura/credits/)). Full third-party license boundaries and provenance disclosures are documented in [THIRD_PARTY.md](./THIRD_PARTY.md) and [DISCLOSURE.md](./DISCLOSURE.md).

### Citation

If you use VoxFigura in teaching, publications, or perceptual experiments, please cite:

```bibtex
@software{jing2026voxfigura,
  author  = {Jing, Liwen},
  title   = {VoxFigura: A Physical Vocal-Tract-Driven Workbench for Experimental Phonetics, Articulation Inversion, and Vocal Synthesis},
  year    = {2026},
  version = {1.2.1},
  url     = {https://github.com/Nephelium/VoxFigura},
  license = {GPL-3.0-or-later}
}
```

---

## Contact & Community

- **Email**: [jinglw3@mail2.sysu.edu.cn](mailto:jinglw3@mail2.sysu.edu.cn)
- **QQ Community Group**: `PhoneticToolbox & VoxFigura` (Group ID: `698116028`)
