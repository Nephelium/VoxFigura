# VoxFigura Trilingual Glossary & Localization Guide (`zh-CN` / `en` / `ja`)

This document is the single authoritative terminology reference for **VoxFigura** across Simplified Chinese (`zh-CN`), English (`en`), and Japanese (`ja`). All UI copy, website pages, documentation, Canvas/SVG overlays, and future upgrades must adhere to this glossary and pass `npm run check:i18n`.

> Alignment baselines: International Phonetic Association (*Handbook of the IPA*), VoQS (*Ball et al. 2018*), Phonetic Society of Japan (日本音声学会, PSJ), VocalTractLab 2.4, and `packages/vocal-tract-view/locales/{zh-CN,en,ja}.mjs`.

---

## 1. Product, Modules & Signature Features

| 简体中文 (`zh-CN`) | English (`en`) | 日本語 (`ja`) | Usage Notes |
| --- | --- | --- | --- |
| VoxFigura | VoxFigura | VoxFigura | Proper brand name; never translate |
| 首页 | Home | ホーム | Navigation tab |
| 发音探索 | Pronunciation Explorer | 発音エクスプローラー | Compact nav: `Explore` / `発音探索` |
| 语音合成 / 语音合成与标注 | Speech Synthesis | 音声合成 | Compact nav: `Synthesis` / `音声合成` |
| 国际音标表 Plus | IPA Chart Plus | 国際音声記号表 Plus | Compact nav: `IPA Plus` / `音標表 Plus` |
| 声道重建 / 声道动态重建 | Vocal Tract Reconstruction | 声道動的再構築 / 声道逆推定 | Action verb uses `声道逆推定` (matches `vocal-tract-view`) |
| 发声调音台 | Voice Quality Mixer | 発声ミキサー | Compact nav: `Voice Mixer` / `発声ミキサー` |
| 声道连续统 | Vocal Tract Continuum | 声道コンティニュアム | Compact nav: `Continuum` / `連続体` |
| 发音词典管理 | Pronunciation Dictionaries | 発音辞書管理 | Compact nav: `Dictionaries` / `発音辞書` |
| 编曲 / 声乐编曲台 | Vocal Arranger | ボーカル編曲 | Compact nav: `Arranger` / `編曲` |
| 剪辑 / 剪辑台 | Video Editor | 動画編集 | Compact nav: `Editor` / `動画編集` (never `舞台` / `Stage` / `ステージ`) |
| 画面 / 合成画面 | Visual / Composited Frame | 映像 / 合成映像 | Monitor picture & visual grading/camera controls (`画面分层` / `Visual Layers` / `映像レイヤー`) |
| 海报题目 | Poster Title | ポスター題名 | Figura right-margin title (`海报题目（右侧标题）` / `Poster Title (Right Margin)` / `ポスター題名（右端タイトル）`) |
| 发音卡工坊 / 发音卡 | Phonetic Card Studio / Card | 発音カード工房 / 発音カード | Modal & header action |
| 声形海报 (Figura) | Figura Poster | 声形ポスター（Figura） | Preserve `Figura` |
| 轻新拟态 | Soft Neumorphism | ソフトニューモーフィズム | Default UI surface style |
| 使用指南 | User Guide | ガイド | Navigation tab |
| 技术报告 / 模型报告 | Technical Report | 技術レポート | Model architecture & benchmarks |
| 设置 | Settings | 設定 | Top bar / navigation |
| 关于 | About | 情報 / このアプリについて | Compact nav: `About` / `情報` |
| AI 助手 | AI Assistant | AI アシスタント | Right drawer |
| 双音对比台 | Dual-Sound Comparison View | 二音比較ビュー | Explore comparison view |
| 古今全音 | All-Era Sinitic (*Diachronic & Dialectal*) | 古今全音（通時・諸方言音読） | Website & *Li Sao* showcase |
| 真人实证 | Empirical Human Corpus | 実話者データ実証 | Website section |
| 声门语谱 | Glottis & Spectrogram | 声門・スペクトログラム | Website section |

---

## 2. Core Phonetics, Articulation & Acoustics

| 简体中文 (`zh-CN`) | English (`en`) | 日本語 (`ja`) | Notes |
| --- | --- | --- | --- |
| 声道构型 / 模型默认构型 | Vocal-tract pose / Model default poses | 声道構形 / モデル既定構形 | `構形` matches `vocal-tract-view/locales/ja.mjs` |
| 协同发音 | Coarticulation | 調音結合 | PSJ standard (never `協同発音`) |
| 调音部位 / 调音方式 | Place / Manner of articulation | 調音位置 / 調音方法 | PSJ standard |
| 无闻除阻 `[◌̚]` | No audible release (Unreleased) | 無開放 | PSJ official IPA term |
| 声道截面积 / 面积函数 `A(x)` | Cross-sectional area / Area function `A(x)` | 声道断面積 / 面積関数 `A(x)` | Matches `ja.mjs` |
| 声道传递函数 `H(f)` | Vocal-tract transfer function `H(f)` | 声道伝達関数 `H(f)` | Matches `ja.mjs` |
| 肺气流音 / 非肺气流音 | Pulmonic / Non-pulmonic | 肺気流音 / 非肺気流音 | IPA chart headers |
| 挤喉音 / 喷音 | Ejective | 放出音 | PSJ official |
| 内爆音 | Implosive | 入破音 | PSJ official |
| 搭嘴音 / 啧音 | Click | 吸着音 | PSJ official |
| 塞音 / 塞擦音 / 擦音 | Plosive (Stop) / Affricate / Fricative | 破裂音 / 破擦音 / 摩擦音 | PSJ official |
| 颤音 / 拍音或闪音 / 近音 | Trill / Tap or Flap / Approximant | ふるえ音 / たたき音・はじき音 / 接近音 | PSJ official |
| 边近音 / 边擦音 | Lateral approximant / Lateral fricative | 側面接近音 / 側面摩擦音 | PSJ official |
| 附加符号 / 超音段 | Diacritics / Suprasegmentals | 補助記号 / 超分節的特徴 | PSJ official |
| 宽式记音 / 严式记音 | Broad / Narrow transcription | 簡略表記 / 精密表記 | Standard Japanese phonetics |
| 基频 (`F0`) / 共振峰 (`F1–F5`) | Fundamental frequency (`F0`) / Formants (`F1–F5`) | 基本周波数 (`F0`) / フォルマント (`F1–F5`) | Matches `ja.mjs` |
| 语谱图 | Spectrogram | スペクトログラム | Matches `ja.mjs` |
| 声门下压 (`PR`, Pa) | Subglottal pressure (`PR`, Pa) | 声門下圧 (`PR`, Pa) | Units remain `Pa` in UI |
| 腭咽口 / 软腭 / 硬腭 / 会厌 | Velopharyngeal port / Velum / Hard palate / Epiglottis | 鼻咽腔口 / 軟口蓋 / 硬口蓋 / 喉頭蓋 | Matches `ja.mjs` |
| 五度标调 / 五度调值 | Five-level tone scale / Chao tone letters | 五度式声調表記 / 趙元任五度調値 | Standard tonology |
| 连读变调 | Tone sandhi | 連続変調 | Standard Chinese linguistics in JA |
| 辅音抢拍 / 抢拍调度 | Consonant pre-beat / Pre-beat alignment | 子音先取り配置（プリビート） | Arranger timing |
| 目标近似模型 (`qTA`) | Quantitative Target Approximation (`qTA`) | 定量的目標近似モデル (`qTA`) | Xu & Wang (2001) |
| 自动增益 / 原始电平 | Auto Gain / Raw Level | オートゲイン / 原音レベル | Synthesis gain modes |

---

## 3. Voice Quality (VoQS) & M33 Phonation Presets

| ID | VoQS | 简体中文 (`zh-CN`) | English (`en`) | 日本語 (`ja`) |
| --- | --- | --- | --- | --- |
| `modal` | `V` | 常态浊声 | Modal voice | 通常発声 |
| `pressed` | `V͈` | 紧声 | Pressed voice | りきみ声 |
| `breathy` | `V̤` | 气声 | Breathy voice | 息もれ声 |
| `whispery` | `Ṿ` | 耳语声 | Whispery voice | ささやき声（有声） |
| `whisper` | `W` | 耳语 | Whisper | ささやき（無声） |
| `voiceless` | `V̥` | 清化 | Voiceless | 無声化 |
| `creaky` | `V̰` | 嘎裂声 | Creaky voice | きしみ声 |
| `creak` | `C` | 嘎裂 | Creak | きしみ（クリーク） |
| `whispery_creaky` | `V̰̣` | 耳语嘎裂声 | Whispery creaky voice | ささやききしみ声 |
| `falsetto` | `F` | 假声 | Falsetto | ファルセット |
| `whispery_falsetto` | `F̣` | 耳语假声 | Whispery falsetto | ささやきファルセット |
| `creaky_falsetto` | `F̰` | 嘎裂假声 | Creaky falsetto | きしみファルセット |
| `whispery_creaky_falsetto` | `F̰̣` | 耳语嘎裂假声 | Whispery creaky falsetto | ささやききしみファルセット |
| `raised_larynx` | `L̝` | 喉位偏高声 | Raised-larynx voice | 喉頭挙上発声 |
| `lowered_larynx` | `L̞` | 喉位偏低声 | Lowered-larynx voice | 喉頭下降発声 |

---

## 4. UI Skins & Backdrops

| ID | 简体中文 (`zh-CN`) | English (`en`) | 日本語 (`ja`) |
| --- | --- | --- | --- |
| `neumorphism` | 轻新拟态 | Soft Neumorphism | ソフトニューモーフィズム |
| `clay` | 轻黏土 | Soft Clay | ソフトクレイ |
| `glass` | 液态磨砂 | Liquid Glass | リキッドガラス |
| `minimal` | 极简仪器 | Minimal Instrument | ミニマル計器 |
| `material` | Material | Material 3 | Material 3 |
| `swiss` | 瑞士网格 | Swiss Grid | スイスグリッド |
| `bauhaus` | 包豪斯 | Bauhaus | バウハウス |
| `brutal` | 轻新粗野 | Soft Brutal | ソフトブルータル |
| `aurora` | 折光纸幕 | Folded Paper | 折り紙の光幕 |
| `spectrum` | 潮汐海岸 | Tidal Coast | 潮汐の海岸 |
| `radar` | 叠色套印 | Overprint Layers | 重色版画 |
| `topo` | 岸边芦影 | Reeds by the Shore | 岸辺の葦影 |
| `plain` | 雾面底色 | Matte Tint | マット無地 |
| `red-canyon` | 赭岩峡谷 | Red Canyon | 赤岩渓谷 |
| `moss-grove` | 苔林微光 | Moss Grove | 苔むす針葉林 |
| `alpine-ice` | 霜岭长天 | Alpine Ice | 雪嶺と氷原 |
| `neon-alley` | 雨巷霓虹 | Neon Alley | 雨夜のネオン路地 |
| `lunar-crater` | 月面环山 | Lunar Crater | 月面クレーター |
| `glazed-tiles` | 金釉拼砖 | Glazed Tiles | 釉薬タイル |
| `ringed-world` | 紫暮星环 | Ringed World | 星環の薄明 |

---

## 5. Strict Translation Boundaries

1. **Preserve verbatim (never translate)**:
   - All IPA / extIPA / VoQS symbols, brackets, tone letters, tie bars, and VoQS scope syntax (`{F ... F}`, `{W ... W}`).
   - Official brand and model proper names: `VoxFigura`, `PhoneticToolbox`, `Vox2Tract-Lite`, `Tract2Vox-Lite`, `IPA2Tract-Lite`, `Vox2Align-Lite v2`, `Vox2Spk-Lite`, `Text2Prosody-Lite`, `Tract2Area-Proxy`, `DPDFNet`, `SwiftF0`, `SenseVoice-Small`, `VocalTractLab 2.4`, `M33`, `V5-Hybrid-TD-FIR`, `CMUdict`, `MCPDict`, `Praat`, `TextGrid`.
   - Physical units, parameter identifiers, and file extensions (`Hz`, `Pa`, `ms`, `st`, `cm`, `F0`, `PR`, `CA`, `TCX`, `.vcproj`, `.TextGrid`, `.wav`, `.mp4`).
   - Frozen regression test utterances (`['nɔməl 'vɔɪs. {F fɔl'sɛtoʊ F}. {W 'wɪspəɹi W}]`).
2. **Preserve object-language specimens + localize framing/glosses**:
   - Literary, dialectal, and historical Chinese specimens (*Pipa Xing* 《琵琶行》, *Li Sao* 《离骚》, *Spring River* 《春江花月夜》, Mandarin `算 [swan⁵¹]` vs. English `swan [swɒn]`, Cantonese/Min/Wu/Old Chinese examples) keep their original characters, recordings, and IPA intact; translate titles, credits, tone explanations, and scholarly annotations.
3. **Japanese UI tone**:
   - Buttons, tabs, and headers use concise nouns or short dictionary-form actions (`合成`, `再生`, `読み込み`, `書き出し`).
   - Descriptions, tooltips, and error messages use polite `です・ます` form matching `packages/vocal-tract-view/locales/ja.mjs`.
