<div align="center">

<img src="./public/app-icon.png" alt="VoxFigura Logo" width="88" height="88" />

# VoxFigura

[English](./README.md) | [简体中文](./README.zh-CN.md) | **日本語**

**物理声道駆動型の実験音声学・発音注釈・声道動的再構築・ボーカル編曲ワークベンチ**

<br/>

<a href="https://www.phonetictoolbox.com/voxfigura/"><img src="https://img.shields.io/badge/%E5%85%AC%E5%BC%8F%E3%82%B5%E3%82%A4%E3%83%88%E3%83%BB%E3%83%87%E3%83%A2_(%E4%B8%AD%E5%9B%BD%E3%83%9F%E3%83%A9%E3%83%BC)-d94326?style=for-the-badge&logo=googlechrome&logoColor=white" height="36" alt="公式サイト（中国ミラー）"/></a>&nbsp;
<a href="https://www.phonetictoolbox.com/voxfigura/app/"><img src="https://img.shields.io/badge/%E3%82%AA%E3%83%B3%E3%83%A9%E3%82%A4%E3%83%B3%E7%89%88%E3%82%92%E8%B5%B7%E5%8B%95_(%E4%B8%AD%E5%9B%BD%E3%83%9F%E3%83%A9%E3%83%BC)-059669?style=for-the-badge&logo=vercel&logoColor=white" height="36" alt="オンライン版を起動（中国ミラー）"/></a>&nbsp;
<a href="https://www.phonetictoolbox.com/voxfigura/downloads/VoxFigura-public-1.1.7-win-x64-cpu-api-local.exe"><img src="https://img.shields.io/badge/Windows_%E3%83%9D%E3%83%BC%E3%82%BF%E3%83%96%E3%83%AB%E7%89%88_v1.1.7-1d4ed8?style=for-the-badge&logo=windows&logoColor=white" height="36" alt="Windows ポータブルデスクトップ版 v1.1.7 ダウンロード"/></a>&nbsp;
<a href="https://www.phonetictoolbox.com/voxfigura/downloads/VoxFigura-android-1.1.9-offlineFull-release.apk"><img src="https://img.shields.io/badge/Android_%E3%82%AA%E3%83%95%E3%83%A9%E3%82%A4%E3%83%B3%E7%89%88_v1.1.9-0f766e?style=for-the-badge&logo=android&logoColor=white" height="36" alt="Android オフラインクライアント v1.1.9 ダウンロード"/></a>&nbsp;
<a href="https://nephelium.github.io/VoxFigura/"><img src="https://img.shields.io/badge/GitHub_Pages_%E5%85%AC%E5%BC%8F%E3%83%9F%E3%83%A9%E3%83%BC-4f46e5?style=for-the-badge&logo=github&logoColor=white" height="36" alt="GitHub Pages 公式ミラー"/></a>

<br/><br/>

[![Version](https://img.shields.io/badge/version-v1.1.7-2563eb.svg)](https://github.com/Nephelium/VoxFigura)
[![Languages](https://img.shields.io/badge/i18n-zh--CN%20%7C%20en%20%7C%20ja-0ea5e9.svg)](./docs/i18n-glossary.md)
[![Project Home](https://img.shields.io/badge/Project%20Site-phonetictoolbox.com%2Fvoxfigura-d94326.svg)](https://www.phonetictoolbox.com/voxfigura/)
[![Web App Mirror](https://img.shields.io/badge/Live%20Web%20App-CN%20Mirror-10b981.svg)](https://www.phonetictoolbox.com/voxfigura/app/)
[![GitHub Pages](https://img.shields.io/badge/GitHub%20Pages-Web%20App-6366f1.svg)](https://nephelium.github.io/VoxFigura/app/)
[![License: GPL v3](https://img.shields.io/badge/License-GPL--3.0--or--later-10b981.svg)](./LICENSE)
[![Frontend](https://img.shields.io/badge/Frontend-Vue%203%20%2B%20TypeScript%20%2B%20Three.js-42b883.svg)](./package.json)
[![Inference](https://img.shields.io/badge/Inference-Pure%20ONNX%20Runtime%20CPU%20%2B%20WASM-0284c7.svg)](#voxfigura-core-22-m33-オンデバイス-9-モデル純-onnx-構成)
[![Desktop](https://img.shields.io/badge/Windows%20x64-Tauri%202%20Portable-1d4ed8.svg)](#方法-1windows-x64-単一ファイルポータブルデスクトップ版v117)
[![Android](https://img.shields.io/badge/Android%208.0%2B-APK%20v1.1.9-0f766e.svg)](https://github.com/Nephelium/VoxFigura-Android/releases)

[公式サイト（中国ミラー）](https://www.phonetictoolbox.com/voxfigura/) · [オンライン版（中国ミラー）](https://www.phonetictoolbox.com/voxfigura/app/) · [謝辞・参考文献](https://www.phonetictoolbox.com/voxfigura/credits/) · [GitHub Pages 公式サイト](https://nephelium.github.io/VoxFigura/) · [GitHub Pages アプリ](https://nephelium.github.io/VoxFigura/app/) · [発音エクスプローラー](#発音エクスプローラー文献リーダーとインタラクティブガイド) · [9 つの主要モジュール](#9-つの主要モジュール詳細と画面プレビュー) · [M33 9 モデル構成](#voxfigura-core-22-m33-オンデバイス-9-モデル純-onnx-構成) · [構成とドキュメント索引](#システム構成とモジュール別ドキュメント索引) · [クイックスタート](#クイックスタートとマルチプラットフォーム導入)

</div>

---

**VoxFigura** は、言語学・実験音声学の研究、発声・声楽教育、音声科学の普及制作のために設計された物理声道駆動型の統合ワークベンチです。これまで 3 次元調音シミュレーター（VocalTractLab 2.4）、Praat TextGrid によるラベリング、ニューラルボコーダー、方言フィールド調査の声調分析、数字譜によるボーカル編曲、ノンリニア動画編集へと分断されていた作業工程を単一のプロジェクト形式（`.vcproj`）に統合し、**48,000 Hz 整数サンプル**と半開区間 `[start_smp, end_smp)` に基づくドリフトのないタイムラインを実現します。

**v1.1.7（Core 2.2 M33）** では、中核となる物理・ニューラルパイプラインを **M33 33 次元声道・声門力学空間**（独立した舌根 `TRX/TRY`、独立した喉頭高 `LH`、13 次元 G2019 音源力学を含む）へ全面移行しました。**24 kHz V5-Hybrid-TD-FIR ハイブリッド時間領域ニューラルボコーダー**（通常の `80–600 Hz` 領域を無改変に保ちつつ、**`600–3200 Hz` 広帯域高音合成**および **`< 80 Hz` 極低域きしみ声の話者音色保持**に対応）、**252 記号の精密表記 IPA 多言語・歌唱アライメントおよび言語非依存の純音素自動ラベリング**、**オンデバイス 9 スロット純 ONNX Runtime モデル群（独自学習 7 モデル＋サードパーティ製オープンソース前処理 2 モデル `DPDFNet2` / `SwiftF0`、合計 80.28 M パラメータ・159.34 MiB）**、**再学習不要の Fitch-Giedd 二重勾配 VTLN と 3-DOF 非均一解剖学的声道変形**、**14 次元 M33 発声ミキサー**、汎用 **「発音エクスプローラー」多形式文献リーダー（PDF / Word / Excel / Wiktionary）**、**韓国語 `ko-mfa-v2`・中古／上古中国語 21 種類の再構音体系（`mc-qieyun-v1`、Polyhedron 2022 / 2014 両体系および宋本『広韻』異体字補録を含む）・『漢字音典』（osfans/MCPDict）ゼロ同梱デュアルチャネル連携**を搭載しています。さらに v1.1.7 では、**普通話の児化対応とワンクリック分割、Praat 風広帯域スペクトログラムおよびトラックの折りたたみ・並べ替え、音素列の反転、`[sil]` 記号なしの純粋な空白区間挿入、オンデマンド WAV 書き出しと長尺参照音声の自動切り出し、声形ポスター右側題名の文字サイズ調整（`50%–160%`）を追加し、初回送出時の二重声道重なりや全クリップ削除後にタイムラインが細く潰れる不具合を修正**し（v1.1.6 の自動舒入声等長と閉鎖音境界編集、v1.1.5 の編曲ピアノロール・総音量・手動スケーリング、v1.1.4 の 200 Hz 解剖学的視覚声道リターゲット・多声部合唱ポスター・辞書永続バックアップも継承）、**Web（WASM + Web ONNX）・Windows 単一ファイルデスクトップ版（v1.1.7）・Android オフラインクライアント（v1.1.9）の 3 環境で同一仕様の体験**を提供します。

![VoxFigura ワークベンチ ホーム画面](./docs/media/screenshots/01-home.webp)

---

## プロジェクトの位置づけと主な特長

従来の実験音声学や物理モデル歌唱合成では、Praat で TextGrid の区間分割とフォルマント計測を行い、別ソフトで調音パラメータを調整し、外部スクリプトでニューラル推論を走らせ、最後に動画編集ソフトで声道アニメーションと字幕を合成するといった煩雑な往復が必要でした。VoxFigura は統一物理制御空間と疎結合アーキテクチャによって全工程を一気通貫にします。

| 観点 | 従来の分断ワークフロー | VoxFigura v1.1.7 統合ワークベンチ |
| :--- | :--- | :--- |
| **時間軸と物理単位** | ツールごとに浮動小数点ミリ秒で分割し、再サンプリング誤差が蓄積 | 全工程で `48,000 Hz` 整数サンプルと `[start_smp, end_smp)` を厳守。声門下圧は `Pa`（`0–1600 Pa`）に統一し、範囲外入力は暗黙クランプせず明示的に拒否 |
| **制御空間と音源** | 機械的な物理合成か、16 kHz 狭帯域ボコーダーに限定 | **VTL 2.4（48 kHz 65 断面物理声道、Fitch-Giedd VTLN・3-DOF 声道変形対応）** と **Tract2Vox-Lite M33（24 kHz 広帯域 64 次高調波 Glottis-NSF + 512 次元話者埋め込み）** を瞬時に聴き比べ |
| **逆推定・アライメント・韻律** | 巨大な WavLM バックボーンや外部 MFA 環境が必須 | オンデバイス **9 スロット純 ONNX Runtime 構成**（独自 7 モデル＋外部 OSS `DPDFNet2` 雑音抑圧・`SwiftF0` 基本周波数抽出、計 `80.28 M` パラメータ・`159.34 MiB`）。PyTorch 依存ゼロでオフライン CPU 推論 |
| **音声・方言・通時辞書体系** | 辞書、声調曲線、連続変調規則、IPA 構形が別個のスクリプトに分散 | **標準 IPA 381 項目**（extIPA・VoQS 併載）、中国語普通話 10 方式、**中国語歴史音韻 21 方式（`mc-qieyun-v1`）**、**約 2.1 万字の上古音規則生成器**、**『漢字音典』3,000 超の方言・古音点へのゼロ同梱デュアル連携**、韓国語 `ko-mfa-v2`、広東語・英語・日本語オフライン辞書、IndexedDB 永続化、五度式声調専用フォント、趙元任五度 PCHIP 二連キャンバス、非再帰的連続変調を統合 |
| **研究から公開・三言語循環** | 図版を手作業で合成し、動画・字幕・多言語文書の整合性が崩れやすい | モジュール間ワンクリック音声／データ連携、**発音エクスプローラー**、**発音カード工房**（ブラウザ単体 PNG/GIF/MP4）、**ノンリニア動画編集**（`V0–V3` + `A1–A12` + 二段カラオケ字幕）、**`zh-CN` / `en` / `ja` 三言語完全対応**、**Web / Windows / Android 同源配布** |

---

## ライブデモと 3D 連動再構築

### 声道コンティニュアム実機デモ（狭前舌非円唇 `[i]` → 狭後舌円唇 `[u]` 5 段階マトリクス）

実機画面から直接収録したデモです。「声道コンティニュアム」で 5 段階の生理的連続体を生成し、任意のセルをクリックするだけで 2D 正中矢状断面の輪郭、`A+B` 舌位重ね合わせ、`F1–F2` 母音空間軌跡、主要調音パラメータ変化表がリアルタイム連動し、試聴や知覚実験用刺激パッケージの書き出しまで完結します。

![声道コンティニュアム実機デモ](./docs/media/continuum-neural-demo.gif)

> フル 1600×1000 H.264 MP4 デモ動画：[continuum-neural-demo.mp4 を表示またはダウンロード](./docs/media/continuum-neural-demo.mp4)

### リアルタイム 3D 透過頭部・声道連動再構築と声門 3 視点ビュー（ダークテーマ実機）

ブラウザ上で完結する **MediaPipe Face Landmarker（468 点顔面メッシュ）** と **Three.js** により、カメラ映像を一切外部送信せず頭部姿勢追跡と透過頭部メッシュ変形を実行します。オンデバイス 50 Hz の **ネイティブ 33 次元 M33 声道・声門リアルタイム逆推定＋24 kHz `Tract2Vox-Lite V5` スライディング窓声質変換**と同期し、内部 3D 声道・上方喉頭鏡ビュー・Cover–Body 冠状断面粘膜波を同時描画します（`3/4 透過`・`側面声道`・`正面特徴`・`声帯フォーカス`・`全頭透過` の 5 視点を切り替え可能、デスクトップ版・ブラウザ版ともに動作中の話者音色・発声タイプ即時切替に対応）。

![リアルタイム 3D 透過頭部と声道連動再構築](./docs/screenshots/12-live-head-3d.png)

---

## 発音エクスプローラー文献リーダーとインタラクティブガイド

全プラットフォーム（公式サイトオンライン版、GitHub Pages、Windows ポータブルデスクトップ版、Android 版）で利用可能な汎用 **「発音エクスプローラー」多形式文献リーダー**を搭載しています。
- **多形式ローカル文献の直接読み込み**：ローカルの **PDF**（内蔵 `pdf.js` テキスト抽出＋IPA 補助記号結合、1 回最大 200 ページ）、**Word（`.docx`）**、**Excel（`.xlsx`）**（見出しから括弧なし IPA 列を自動検出し「音標列」トグルを提供）、**CSV / TSV**、**Markdown**、**HTML**、プレーンテキストのドラッグ＆ドロップに対応し、`*kˤron` のような歴史音韻再構アスタリスクが斜体として誤変換されないよう保護します。
- **英中 Wiktionary / Wikipedia 内蔵検索**：既定で英語 Wiktionary を開き、完全一致見出しを最上部にハイライト表示します。本文中の `[IPA]`・`/IPA/` はクリック試聴可能な音標ボタンへ自動変換されます（Wiktionary 表記は簡略音素表記が多いため、`/ɹ/` などの精密表記との差異も注記します）。括弧のない裸の IPA もドラッグ選択だけで音標ボタン化・試聴が可能です（いつでも元に戻せます）。
- **右側常駐の声道微調整と A/B 二音比較ビュー**：左クリックで右側 2D/3D 声道アニメーション連動試聴を起動し、その場で F0 曲線の手描き、単音持続時間の伸縮、全体移調が行えます。右クリックで **二音比較ビュー（A/B）** に送り、単音／対照／重ね合わせ表示、連続補間スライダー、`0.5×` スロー再生、`H(f)` フォルマント伝達関数比較を実行できます。
- **実演算インタラクティブガイド**：ローカルエンジンまたはブラウザ WASM パイプラインで実際に演算される目的別シナリオカード、ワークベンチ設計図ホットスポット解説、体験ミニデモを内蔵しています。

| 発音エクスプローラーと二音比較ビュー | インタラクティブガイドとワークフロー案内 |
| :---: | :---: |
| ![発音エクスプローラー画面](./docs/media/screenshots/02-explore-zhihu.webp) | ![インタラクティブガイド画面](./docs/media/screenshots/09-guide.webp) |

---

## 9 つの主要モジュール詳細と画面プレビュー

VoxFigura は **3 つの機能群・9 つの公開ワークスペース**で構成されており、音声・TextGrid・50 Hz 軌跡・声道構形を各モジュール間や発音カード工房へシームレスに引き渡せます。

| 機能群 | モジュール | 主な機能概要 |
| :--- | :--- | :--- |
| **00 文献探索** | **[発音エクスプローラー文献リーダー](#発音エクスプローラー文献リーダーとインタラクティブガイド)** | PDF（200 頁＋補助記号結合）/ `.docx` / `.xlsx`（音標列トグル）/ MD / HTML・Wiktionary 検索、選択範囲のボタン化、右側声道微調整、A/B 二音比較ビュー |
| **01 発音・再構築** | **[音声合成とリアルタイム音響 4 面解析](#1-音声合成とリアルタイム音響-4-面解析)** | 中英日広東韓・歴史中国語・方言混在入力、日本語手動アクセント核、`[IPA]`・`{VoQS}`・`.TextGrid` コンパイル；108 次元位相＋3 次 qTA 調音結合（33D M33）；Fitch-Giedd VTLN・3-DOF 声道変形；65 断面 `A(x)` / `H(f)` / 口唇断面 / 母音空間の 4 面解析；5 層 48 kHz タイムライン |
| **01 発音・再構築** | **[国際音声記号表 Plus](#2-国際音声記号表-plus標準-ipa-381-項目実録音ライブラリ)** | 標準 IPA 381 記号（extIPA・VoQS タブ併載）；308 件の実録音索引（276 録音＋267 手動精密 TextGrid）；コサイン窓による目標フレーム微調整；単音／全件 ZIP（声帯動画付き）書き出し |
| **01 発音・再構築** | **[声道動的再構築と 3 視点解剖連動ビュー](#3-声道動的再構築と-3-視点解剖連動ビュー)** | オンデバイス 50 Hz 33 次元 M33 逆推定、252 記号精密 IPA アライメント／**言語非依存の純音素アライメント**／テキストなし自動ラベリング；9 トラック全パラメータ点検；矢状断面・喉頭鏡・冠状断面の 3 視点；MediaPipe 3D 透過頭部とネイティブ 33D 24 kHz リアルタイム変換 |
| **02 制御・実験** | **[発声ミキサー（M33 14 次元）](#4-発声ミキサーm33-14-次元声門変調二話者器官移植)** | M33 校正済み 14 種類の VoQS プリセット、24 kHz 時変ニューラル変調、14 次元高度声門ダイアログ；二話者 9 トラック器官・韻律・512 次元音色 SLERP 混合；音声リレー元選択・12 種類の発声音響指標 CSV 書き出し |
| **02 制御・実験** | **[声道コンティニュアム](#5-声道コンティニュアム知覚実験用刺激マトリクス)** | 1 軸（2–51 段階）・2 軸（2–16 × 2–8 段階）の阻害音保護付き生理連続体；5 群の調音器官ロック；`A+B` 重ね合わせ・`F1–F2` 軌跡；PsychoPy / E-Prime 用刺激 ZIP 一括書き出し |
| **02 制御・実験** | **[発音辞書管理と方言声調スタジオ](#6-発音辞書管理と方言声調スタジオ)** | UntPhesoca 簡略既定、IndexedDB オフライン辞書、**歴史中国語 20 方式＋2.1 万字上古音規則生成器**、**『漢字音典』3,000 超の方言・古音点ゼロ同梱デュアル連携**＋BYOD 変換器；趙元任五度 PCHIP＋Hz 二連キャンバスと 3 種の非再帰的連続変調 |
| **03 編曲・書き出し** | **[ボーカル編曲](#7-ボーカル編曲5-種類の数字譜ピアノロール子音先取り配置)** | JE・Sparks NMN・jianpu-ly・jianpu-player・Fanqie 数字譜の双方向同期；`《...》` 単字メリスマ指定；子音先取り配置；リアルタイム辞書切替・**欠字一覧と同音字補完**；Salamander ピアノ＆STK 導波管伴奏；MIDI / VSQX / SVP 相互変換 |
| **03 編曲・書き出し** | **[ノンリニア動画編集](#8-ノンリニア動画編集マルチトラック合成カメラワークビート同期)** | `V0–V3`（各最大 8 サブトラック）と `A1–A12`（`A3` 伴奏含む）；8 色調×6 カメラワーク×8 イージング×9 トランジション；ローカル低域ビート検出；1080p MP4 / WebM（デスクトップ FFmpeg・ブラウザ WebCodecs 両対応）＆SRT / ASS |
| **03 編曲・書き出し** | **[発音カード工房](#9-発音カード工房入れ子分割レイアウトと多形式エクスポート)** | 全ワークベンチ横断 16 ウィジェット；再帰分割ツリーと 5 領域スナップ；6 配色×8 スタイル×9 フォント；ブラウザ単体 PNG / GIF / MP4・デスクトップ FFmpeg 書き出し、文脈音源自動連携・マルチプラットフォーム署名 |

---

### 1. 音声合成とリアルタイム音響 4 面解析

精密な発音教育と制御可能な物理・ニューラル音声合成のための中核ワークスペースです。
- **空間設計と直感操作**：上部バーからファイル直接読み込みと必要なときだけ引き出せる「コーパス目録」ドロワーを提供。上段 3 カラムにはフルハイトの「音素置換」パレット（母音・子音・補助記号・お気に入り、`Ctrl` クリックでトラックを変更せずコピー、`/V/`・`/aCa/` 即時試聴）、2D/3D「声道断面」（19 次元微調整サイドバー、有声／無声切替、持続発声ボタン、IPA 構形登録、標準リセット）、および 4 グラフ既定展開の「音響解析」を配置しています。
- **多言語混在コンパイルと解剖学的スケーリング**：中国語普通話・英語・日本語・広東語・韓国語・歴史中国語 20 方式・諸方言辞書・インライン `[IPA]` / `{VoQS}` の混在文を自動分割します（全リポジトリ統一の破擦音等価正規化、五度式声調専用フォント、ふるえ音 `[r / ʀ / ʙ]` の生理的振動持続時間保証を含む）。日本語はオフライン分割辞書による自動アクセント核付与に加え、3 種の手動表記（下げ核 `あ＼め` / `はし↘`、数字型 `雨(1)` / `桜(0)`、モーラ高低列 `こころ(LHL)`）に対応し、`Text2Prosody-Lite` で自然な音素長と連続 F0 を予測します。物理幾何側には再学習不要の **Fitch-Giedd 二重勾配 VTLN**（咽頭腔と口腔の独立伸縮）および **3-DOF 非均一解剖学的声道変形**を組み込んでいます。
- **リアルタイム音響 4 面解析**：**65 断面面積関数 `A(x)`**（任意断面スキャンと最狭狭窄点 `Amin` 自動追跡）、**声道伝達関数 `H(f)`**（口腔極 `F`・口鼻結合極 `P`・反共振零点 `Z` を識別、`5 / 8 kHz` 切替）、**96 点横断面＆正面口唇輪郭**（舌側縁 `TS1–TS3`・`lip_width` 直接ドラッグ）、**F1–F2 音響母音空間図**（原音 Burg 法と構形 `H(f)` の二系統、対数／線形座標、10 秒軌跡表示）を同時描画します。
- **48 kHz 5 層連動タイムライン**：音節 / TextGrid、音素、構形キーフレーム（420–1200 ms 局所試聴ポップアップ）、VoQS 発声タイプ（9 チャネル簡易編集＋準全画面 `1×–6×` エディタ）、3 次臨界減衰 qTA の F0 と `0–1600 Pa` 声門下圧手描きエンベロープを同期表示します。実録音読み込み後は「原音 / DPDFNet 雑音抑圧 / 編集音 / 再合成」4 系統切替、インライン声道逆推定＆アライメント、同期カットに対応します。

![音声合成とリアルタイム音響 4 面解析](./docs/media/screenshots/03-synthesis.webp)

---

### 2. 国際音声記号表 Plus（標準 IPA 381 項目・実録音ライブラリ）

- **標準 IPA 主表と臨床拡張体系**：標準国際音声記号表 **381 項目**を核に、ICPLA 2025 臨床拡張記号 **extIPA（209 項目）** と **VoQS 声質記号（65 項目）** を独立タブとして統合。`PTBIPAPlus` / `Doulos SIL` フォントにより補助記号のズレを防止し、記号・名称・別名・`U+` コードポイント横断検索とホバー解説を提供します。
- **308 件の実録音スペクトログラム対照と目標フレーム微調整**：ローカル実録音 `276` 件・手動精密 TextGrid `267` 件、16 点母音四辺形、原音／声道 F1–F3 フォルマント対照表、`20 ms` Hann 窓 `0–6 kHz` スペクトログラムを内蔵。「編集案構形 / 逆推定静的 / 動的軌跡」を切り替え、50 Hz 軌跡付き実録音では**コサイン窓による増分オーバーレイ**で目標フレームを微調整して再合成できます。
- **安全な派生スキームと研究資料 ZIP 書き出し**：標準プリセットは読み取り専用で保護され、カスタム構形スキームの複製やマイク録音（IndexedDB 保存）に対応。単音構形・補助記号・VoQS 声門アンカーを主タイムラインへ直接挿入でき、単音または全ライブラリの研究資料 ZIP（原音 WAV・TextGrid・再合成 WAV・50 Hz 軌跡 JSON・任意で声帯ストロボ MP4）を書き出せます。

![国際音声記号表 Plus](./docs/media/screenshots/04-ipa-plus.webp)

---

### 3. 声道動的再構築と 3 視点解剖連動ビュー

- **オフライン実録音逆推定と 252 記号精密 IPA アライメント**：`WAV / MP3 / FLAC / OGG / M4A` の読み込みまたはマイク収録から、CPU のみで `Vox2Tract-Lite`（33 次元 M33 逆推定＋65 断面断面積）と `Vox2Align-Lite v2`（252 記号精密 IPA 多言語・歌唱アライメント：**テキスト誘導**・**テキストなし自動ラベリング**・**言語非依存の純音素アライメント**の 3 モード、外部 `.TextGrid` 境界ロック対応）を協調実行します。中央パネルに `0–8 kHz` スペクトログラム（`1×–12×` 拡大、`1 ms / 10 ms` 境界微調整）と **9 トラック全 33 次元 M33 物理パラメータ曲線**、右パネルに正中矢状断面・上方喉頭鏡・Cover–Body 冠状断面の 3 視点（ストロボ／実周波数切替）を連動表示します。
- **非破壊カット・構形登録・オンデマンド文字起こし**：「無音トリミング」「選択範囲カット（`Ctrl+X`）」「取り消し（`Ctrl+Z` 最大 8 段階）」に加え、再生ヘッド位置の線形補間 19 次元構形を IPA 構形ライブラリへ直接割り当て可能。参照テキストは手動入力、自前 DeepSeek API、または UI からワンクリックでユーザー永続キャッシュへ取得するローカル **`SenseVoice-Small`（int8 ONNX）** オフライン認識に対応します。
- **ネイティブ 33 次元リアルタイムマイク合成とワンクリック連携**：デスクトップ版・ブラウザ版ともに**ネイティブ 33 次元声道・声門リアルタイム逆推定＋24 kHz `Tract2Vox-Lite V5` スライディング窓合成**（`0.3–1.2 s` 遅延調整）へ全面移行。発話しながら 3D 透過頭部と声質変換音声をリアルタイム駆動し、話者音色や 33 次元発声タイプを途切れなく切り替えられ、結果を音声合成・発声ミキサー・ボーカル編曲（実話者の調音軌跡を保ったまま別メロディで歌唱）・動画編集・コンティニュアム端点へ一発送信できます。

![声道動的再構築と全パラメータ軌跡](./docs/media/screenshots/05-reconstruct.webp)

---

### 4. 発声ミキサー（M33 14 次元声門変調・二話者器官移植）

- **単話者 M33 24 kHz 時変発声変調**：実測校正済み **14 種類の M33 VoQS プリセット**（通常発声 `V`、息もれ声 `V̤`、りきみ声 `V͈`、きしみ声 `V̰`、ファルセット `F`、ささやき声（有声）`Ṿ`、ささやき（無声）`W`、きしみ（クリーク）`C`、ささやききしみ声 `V̰̣`、ささやきファルセット `F̣`、きしみファルセット `F̰`、ささやききしみファルセット `F̰̣`、喉頭挙上発声 `L̝`、喉頭下降発声 `L̞`）を内蔵。`0–80 ms`（既定 `25 ms`）のガウス平滑化と `voiced_gate / speech_gate` ソフトゲートにより無声子音や無音区間への周期振動混入を防ぎます。任意の録音の定常特徴をワンクリックで個人プリセット化できます。
- **M33 14 次元高度声門パラメータ調整ダイアログ**：左パネルから全 14 次元の物理発声軸（駆動・喉頭高 `PR / LH`、声門幾何 `XB / XT / CA / LAG`、周期振動・声区 `RA / SKEW / REG`、雑音・揺らぎ `ASP_G / ASP_TILT / DP / SHIM / FL`）を分類別に精密調整でき、原音定常値の読込、任意 F0 連動、カスタムソフトゲート設定に対応します。
- **二話者マルチ器官移植・音声リレー・12 種音響検証**：注釈なし調音 DTW・モデルアライメント・TextGrid 共有アンカーで二話者を位置合わせし、**9 トラック**（声門、F0+PR、持続時間・韻律、声道全体、口唇、軟口蓋鼻音化、喉頭高、舌・顎、512 次元話者音色 SLERP）をゴースト参照線付きで個別描画できます。原音・再構築・変調結果・二話者混合のいずれかを音声リレー元として発音カードや下流モジュールへ送信でき、`B` キーで原音・0% 基準・出力を瞬時切替。下部パネルでは狭帯域／広帯域スペクトログラム重畳、スペクトル差 ΔdB、および Iseli-Alwan フォルマント補正済み **12 種類の発声音響指標**（`H1*−H2*`、`H1*−A1*/A2*/A3*`、Hillenbrand CPP、Boersma HNR、スペクトル傾斜など）の確認と UTF-8 CSV 書き出しが行えます。

![発声ミキサー M33 24 kHz 実機画面](./docs/media/screenshots/06-voice-mixer.webp)

![発声ミキサー 14 次元 M33 高度声門パラメータ調整ダイアログ](./docs/screenshots/16-voice-mixer-m33.png)

---

### 5. 声道コンティニュアム（知覚実験用刺激マトリクス）

- **1 軸・2 軸直交刺激マトリクス**：既定実験端点、40 超の自由音素、再構築フレーム、または注釈／雑音抑圧済み実録音を端点 A/B として、1 軸 `2–51` 段階・2 軸 `2–16 × 2–8` 段階の刺激マトリクスを生成。混合比、`F0`、VoQS 発声タイプ、持続時間、`PR` 声門下圧、17 次元 VTL 調音パラメータを組み合わせ可能です。
- **阻害音保護と単一変数ロック**：静的フレーム補間では対数断面積と優勢閉鎖保護を適用し、異なる調音方法／調音位置の破裂音間でも中間段の閉鎖脱落を防止します。5 群の調音器官ロック（口唇・舌背・舌尖・軟口蓋鼻音化・顎）と「端点等持続時間揃え」スイッチを搭載。
- **統合解析と実験刺激パッケージ書き出し**：下部 3 ペインで `A+B / A / B / なし` の破線比較、音声学標準座標の `F1–F2` 母音空間軌跡、上位 6 変化パラメータ表を提示。全 `.wav`・`manifest.json`・UTF-8 BOM `acoustic_table.csv` を束ねた **知覚実験刺激 ZIP**、連続連結 WAV、WebM 声道アニメーションをワンクリック書き出しできます。

![声道コンティニュアム](./docs/media/screenshots/06b-continuum.webp)

---

### 6. 発音辞書管理と方言声調スタジオ

- **3 層辞書優先度と多言語・通時音韻基盤**：普通話の既定表記に汎用 **UntPhesoca 簡略表記**を採用し、よく使う辞書のピン留め、単音節／語流の二段階試聴、大容量個人辞書の **IndexedDB** オフライン永続化を実現。「個人辞書（最優先）」「内蔵多言語・通時辞書（普通話 10 方式、英語 CMUdict、日本語仮名＋東京アクセント分割辞書 `ja-accent-v1`、韓国語 43 音素 `ko-mfa-v2`、上古音から民国老国音まで貫く**中国語歴史音韻 20 方式 `mc-qieyun-v1`**）」「方言辞書（`sinitic-dialects-v1`・独自方言・外部インポート）」を一元管理します。王力 1985・李方桂 1971・6 母音テンプレートを備えた**上古音規則生成器**により約 **2.1 万字**の個人上古音辞書を動的導出できます。
- **『漢字音典』（osfans/MCPDict）ゼロ同梱デュアル連携と BYOD 変換器**：著作権およびライセンス順守のため、**VoxFigura 本体は『漢字音典』や BS2014 などの権利制約テーブルを一切同梱・ホスト・中継配布せず**、ユーザー端末側で完結する入口を提供します（権利保護テーブルは個人学習・研究用途限定）：① **オンライン地点別オンデマンド取得**（Web・デスクトップ共通。公式リポジトリの jsDelivr / GitHub raw から数十 KB の単一地点表を直接取得し IPA 検証・整形後に IndexedDB へ保存、**3,000 超の方言・古音点**へ即アクセス）；② **ローカル一括読み取り専用マウント**（デスクトップ・Android 向けにユーザー自身が取得した `MCPDict.APK` / `mcpdict.db` をローカル参照）；③ **純フロントエンド BYOD 変換器**（古漢語自動判定 / BS2014 / 鄭張 ASCII / Starostin・Shupin（成都四川語）・武漢・邵東湘語・台湾大埔客語・興化平話・音典単表に対応）。
- **二連キャンバス手描き声調と決定的連続変調**：上段キャンバスは単調性保持 **PCHIP** 3 点補間で趙元任五度調値（1–5 度）を編集し、下段キャンバスは話者参照声域（石鋒 T 値対数尺度）で広音域 `> 0 Hz` の基本周波数を精密調整（実録音フィッティング対応）。連続変調は `lexical` → `word_pattern` → `pair` の単一走査で決定的に適用され、入声の無開放 `[◌̚]` にも対応します。

![発音辞書管理と方言声調スタジオ](./docs/media/screenshots/06c-dictionary.webp)

---

### 7. ボーカル編曲（5 種類の数字譜・ピアノロール・子音先取り配置）

- **5 種類の主流数字譜双方向同期とリアルタイム辞書切替**：**JE 譜**・**Sparks NMN**・**jianpu-ly**・**jianpu-player**・**Fanqie 数字譜（`.jps`）**にネイティブ対応し、`《...》` による単字メリスマ表記と `ppp–fff` 強弱（声門下圧へ写像）をピアノロールと双方向同期します。トラック単位で歴史中国語・諸方言・韓国語・個人辞書を即座に切り替え可能で、**欠字一覧と同音字ワンクリック補完**や『琵琶行』長編歌唱デモを内蔵しています。
- **厳密な無声頭子音先取り配置（プリビート）と物理楽器伴奏**：オープンソース物理歌唱合成器 CHIMERA に着想を得て v1.1.2 でさらに洗練された「子音先取り配置（プリビート）」により、連続する無声阻害音（破裂音・摩擦音・破擦音）の頭子音を拍頭より前へ配置し、介音・有声子音・主母音核を 48 kHz 整数拍点へ厳密一致させます。伴奏は **Salamander Grand Piano v3** サンプルおよび **STK デジタル導波管楽器**（洞簫・竹笛・二胡・バイオリン・古筝・琵琶・ギター等）を内蔵。
- **実話者調音による再歌唱と DAW 相互運用**：「声道動的再構築」で抽出した実話者の動的調音軌跡を編曲台へ送り、数字譜／ピアノロールの旋律で歌い直すことが可能。標準マルチトラック `.mid`（UTF-8 / GB18030 / Shift-JIS 歌詞自動判定）、VOCALOID `.vsqx`、Synthesizer V `.svp` の双方向入出力、ならびに Praat `.TextGrid` / `.PitchTier` 書き出しに対応します。

![ボーカル編曲](./docs/media/screenshots/07-arranger.webp)

---

### 8. ノンリニア動画編集（マルチトラック合成・カメラワーク・ビート同期）

- **同軸マルチサブトラック編集**：統一 `48,000 Hz` タイムライン上で `V0` スタジオ背景（8 色調＋透視床面＋6 カメラワーク＋手持ち揺れ）、`V1` 2D/3D リアルタイム声道解剖（複数パート自動画面分割＋6 描画スタイル）、`V2` キャラクター立ち絵、`V3` カラオケ風ソフトエッジ二段字幕（本文＋`0.52×` IPA、朗読「声形ポスター」でのスマート IPA 文節結合対応）、`A1–A12`（`A3` 伴奏含む）音声ミキシングを管理。連動編集と文字単位分割に対応します。
- **ローカル映画風エフェクトとビート同期**：Newton–Raphson 三次ベジェ 8 種イージング、9 種 Canvas 2D トランジション、ビネット／フィルムグレイン／ブルーム後処理、3 種モンタージュエンドカードを内蔵。`45–160 Hz` 低域包絡線と最小二乗回帰による純フロントエンド BPM・強拍検出でマグネットビート合わせやパルス／フラッシュ／シェイク演出を実現します。
- **同一レンダリング核によるマスター書き出し**：1280×720 プレビューと `1920×1080` MP4（H.264 30/60 fps：デスクトップ版 FFmpeg と Web 単体 WebCodecs の双方に対応）／WebM が同一の描画核を共有し、`48 kHz` マスター音声（`WAV / FLAC / MP3 / M4A`）およびマルチトラック `.srt` / `.ass` 字幕を書き出せます。

![ノンリニア動画編集](./docs/media/screenshots/08-editor.webp)

---

### 9. 発音カード工房（入れ子分割レイアウトと多形式エクスポート）

- **全ワークベンチ横断 16 ウィジェット**：声道断面、声門・声帯、横断面・口唇、`A(x)`、`H(f)`、音響母音空間、調音パラメータ表、波形・スペクトログラム、IPA 参照カード、合成タイムライン、再構築軌跡、発声ミキサー包絡、コンティニュアム格子、方言五度声調、編曲数字譜、動画編集トラックを一括収録し、稼働状態バッジを自動表示します。
- **再帰分割ツリーと 5 領域ドラッグスナップ**：スロットの四辺 24% 領域へドロップすると入れ子分割を生成し、中央 52% 領域では入替や余白スロット配置（書き出し時は破線枠を自動非表示）を実行。40 段階の独立アンドゥ履歴とレイアウトプリセット永続化を備えています。
- **3 形式クロスプラットフォーム書き出しとマルチプラットフォーム署名**：6 配色×8 スタイル×9 フォント、カスタム著者署名、文脈音源の自動マッチング、`360–3840 px` 自由解像度に対応。**PNG** はブラウザ上でミリ秒級オフスクリーン描画＆クリップボード直コピー、**MP4**（24/30 fps、48 kHz AAC 音声付可）と **GIF**（12/15/20 fps 2 パスパレット最適化）は**ブラウザ単体ネイティブエンコード**とデスクトップ代理 FFmpeg 出力（上限 450 フレーム / 15 秒）の双方に対応します。

![発音カード工房](./docs/media/screenshots/14-card-studio.webp)

#### 発音カード工房 実機書き出しサンプル（高精細静止 PNG × 同期アニメーション GIF）

以下の 4 点はいずれも「発音カード工房」から実際の音声合成・実録音解析・コンティニュアムデータをもとに直接レンダリング書き出しした作例です。

| `[i]` 狭前舌非円唇母音・研究用 4 面カード（1:1 ミニマル白 PNG） | `[i]` 声道 × 声門粘膜波 × スペクトログラム同期動画（GIF · 12 fps） |
| :---: | :---: |
| ![発音カード作例：狭前舌非円唇母音 4 面カード](./docs/media/screenshots/card-demo-ipa-quad.webp) | ![発音カード作例：声道・声門同期 GIF](./docs/media/card-demo-ipa-animated.gif) |

| 多言語混在＆VoQS ファルセット／ささやきタイムライン（16:9 ブループリント） | 普通話「算」`[swan⁵¹]` → 英語「swan」`[swɒn]` 連続体（4:3 校正紙カード） |
| :---: | :---: |
| ![発音カード作例：多言語音声合成ブループリント](./docs/media/screenshots/card-demo-synth-blueprint.webp) | ![発音カード作例：声道コンティニュアム特集カード](./docs/media/screenshots/card-demo-continuum-paper.webp) |

---

## 主要構文リファレンスと研究用エクスポート一覧

<details>
<summary><strong>展開して表示：多言語混在、日本語アクセント核、<code>[IPA]</code> ポーズ、<code>{VoQS}</code> 入れ子、5 種類の数字譜構文</strong></summary>

### 1. 音声合成の多言語混在・日本語アクセント核・`[IPA]` / `{VoQS}` 構文

```text
# 1 文内に中国語・英語・日本語＋日本語手動アクセント核＋インライン [IPA]＋VoQS 入れ子を混在
今天天气真好。What a gorgeous day! 今日はいい天気ですね。 あ＼め と 桜(0) と こころ(LHL)。 [ˈnɔməl ˈvɔɪs. {F "falsetto" F}. {W ˈwɪspəɹi W}]

# 日本語アクセント核の 3 種の手動表記（核位置決定後、Text2Prosody-Lite が持続時間と連続 F0 を生成）
- 行内下げ核記号 : あ＼め (H↘ L) · はし↘ (L H↘) · はしꜜ (L H↘)
- 語末数字型     : 雨(1) · 橋(2) · 桜(0) · 日本語(0)
- モーラ高低列   : さくら(LHH) · あめ(H↘L) · こころ(LHL)

# [IPA] 括弧内の音節分割・ポーズ・連結規則
- 通常空白、語内密着 . (例: [ˈnɔ.məl])、連結弧 ‿          -> 0 ms 連続遷移
- 連続声調記号列 (例: [kʰɛ˥ɕin˥tɕjəʊ˦˩xaʊ˨˩])            -> 声調記号直後で自動 0 ms 音節分割
- カンマ , または IPA 副韻律境界 |                         -> 180 ms 短ポーズ (phraseEnd=true)
- 語末／独立ピリオド .、中黒 ·、主韻律境界 ‖               -> 350 ms 長ポーズ (phraseEnd=true)

# VoQS 段階度と多層入れ子（Ball, Esling & Dickson 2018）
- {1V̤ 弱い息もれ声 1V̤}  /  {2V̤ 中程度(既定) 2V̤}  /  {3V̤ 100% 息もれ声 3V̤}
- 喉頭高と発声タイプの入れ子：{L̝ 1V͈ ta˥˥ {2V̰ ta˨˩ 2V̰} 1V͈ L̝}
- 波括弧内に中・英・日テキストを埋め込む場合は二重引用符を使用：{F "falsetto" F} · {C "你好" C} · {W "こんにちは" W}
```

### 2. ボーカル編曲 5 種類の数字譜 `《...》` 単字メリスマ構文比較

| 記譜方式 | 単字メリスマとオクターブ／音価の代表表記 | 保持されるネイティブ機能 |
| :--- | :--- | :--- |
| **JE 譜（既定）** | `《[3]/ [2]/》` · `(5)` 低オクターブ · `[1]` 高オクターブ · `[[1]]` 2 オクターブ上 | `/` 半分、`.` 付点、`-` 延音、`:N` 精密拍、歌詞内挿 `歌《[3]/ [2]/》` |
| **Sparks NMN** | `《(3' 2')》` · `6,` 低オクターブ · `1'` 高オクターブ | 後置 `'` / `,` オクターブ、`(...)` 連桁グループ、`{<...>}` 小節属性 |
| **jianpu-ly** | `《q3' q2'》` · `s1` · `d2` · `3[ q1 q2 q3 ]` | `q/s/d/h` 音価接頭辞、`~` タイ、連符、`R{...}` 反復ブロック |
| **jianpu-player** | `《('3 '2)_》` · `.6` · `[1 3 5]` | 前置 `'` / `.` オクターブ、`(1 2)_` 共通連桁、`[]` 和音、`{}` 多声部 |
| **Fanqie (`.jps`)** | `Q: 《3'/ 2'/》 5- &ff` | 後置 `'` / `,` オクターブと `/` `-` 音価、`&p` / `&ff` 強弱、レイアウト指定自動スキップ |

</details>

<details>
<summary><strong>展開して表示：全ワークスペース 研究・制作インポート／エクスポート対応表</strong></summary>

| ワークスペース | 対応インポート形式 | 対応エクスポート形式・研究ペイロード |
| :--- | :--- | :--- |
| **発音エクスプローラー** | `PDF`（最大 200 頁）、`.docx`、`.xlsx`、`CSV/TSV`、`MD`、`HTML`、プレーンテキスト、英中 Wiktionary / Wikipedia | 選択範囲 IPA ボタン試聴、声道／韻律微調整後の音声合成転送、A/B 二音比較カード、16:9 発音カードスナップショット |
| **音声合成** | `WAV / MP3 / FLAC / OGG / M4A`、`.TextGrid`、`.vcproj` | `.vcproj`、合奏／単文 `WAV / MP3`、Praat `.TextGrid`、`.PitchTier`、`50 Hz` 全フレーム／分節等分／単フレーム CSV |
| **国際音声記号表 Plus** | マイク個人お手本録音（IndexedDB） | 単音・全ライブラリ研究資料 **ZIP**（手動アライメント原音 `WAV`、`.TextGrid`、再合成 `WAV`、50 Hz 軌跡 `JSON`、`manifest.json`、任意で声帯ストロボ `MP4`） |
| **声道動的再構築** | 一般音声形式、`.TextGrid`、マイクリアルタイムストリーム（33D M33） | 修正済み `.TextGrid`、定常フレーム線形補間の IPA 構形登録、下流 5 ワークスペースへの一括送信 |
| **発声ミキサー** | 0.04–15 秒ドライ音声、`.TextGrid`、音声リレー元 | 無圧縮 `WAV`（ニューラル 24 kHz / 物理 48 kHz）、**12 種発声品質指標 UTF-8 BOM CSV**、同期トリム済み `.TextGrid` |
| **声道コンティニュアム** | プリセット、自由音素、再構築フレーム、注釈付き録音 | **知覚実験刺激 ZIP**（`wav/*.wav` + `manifest.json` + `acoustic_table.csv`）、0.22 秒間隔連結 `WAV`、単セル `WAV`、WebM 声道動画、パラメータ `JSON` |
| **発音辞書管理** | UTF-8 `CSV / TSV / XLSX / TXT`、辞書 `JSON`、『漢字音典』地点別取得・ローカル `APK / DB` マウント、上古音規則生成 | 個人辞書／方言辞書 `JSON`（`vocalcut.dialect/1`、19 次元構形付き）、ローカル IndexedDB 永続化 |
| **ボーカル編曲** | `.mid / .midi`、VOCALOID `.vsqx`、SynthV `.svp` | `.mid`、`.vsqx`、`.svp`、ミックス／ステム `WAV / MP3`、ドライボーカル、`.TextGrid`、`.PitchTier`、`.vcproj` |
| **ノンリニア動画編集** | 音声・動画、画像、`.srt / .ass`、`.TextGrid`、`.vcproj / .ptb-duet` | `1920×1080 MP4`（`H.264 30/60 fps`）、`WebM`、`48 kHz` マスターミックス（`WAV / FLAC / MP3 / M4A`）、マルチトラック `.srt / .ass` 二段字幕 |
| **発音カード工房** | 全ワークベンチ 16 ウィジェットのライブ状態＆7 系統動的ソース | `360–3840 px` オフスクリーン `PNG`（クリップボード対応）、`MP4`（`H.264 + AAC`、`<= 450` フレーム / `15 s`）、2 パスパレット最適化 `GIF` |

</details>

---

## VoxFigura Core 2.2 (M33) オンデバイス 9 モデル純 ONNX 構成

全推論パイプラインは **純 ONNX Runtime ローカル CPU 実行**（PyTorch ランタイム依存ゼロ）に統一され、カード単位のホットプラグ着脱・フォルダ一括読込・外部 `.onnx` 差し替えに対応します。v1.1.7 の標準構成は **9 スロットの純 ONNX モデル**（合計 **80.28 M パラメータ・159.34 MiB**）で、**独自学習コアモデル 7 種**（**77.67 M パラメータ・149.20 MiB**）と **サードパーティ製オープンソース前処理モデル 2 種**（雑音抑圧 `DPDFNet2`・基本周波数抽出 `SwiftF0`、当プロジェクトの独自学習ではありません）から成ります。

> **サードパーティ製オープンソースモデルに関する注記**：下表の **`DPDFNet2`**（雑音抑圧前処理、[ceva-ip/DPDFNet](https://github.com/ceva-ip/DPDFNet)、Apache-2.0）および **`SwiftF0 0.3.0`**（基本周波数抽出前処理、[lars76/swift-f0](https://github.com/lars76/swift-f0)、MIT）は外部オープンソースモデルを統合したものであり、VoxFigura の独自学習モデルではありません。各ライセンス全文は [THIRD_PARTY.md](./THIRD_PARTY.md) をご覧ください。

| スロット | Core 2.2 (M33) 公式モデル | 帰属とアーキテクチャ | パラメータ数 | サイズ (ONNX) | 主な役割と実測ベンチマーク |
| :--- | :--- | :--- | ---: | ---: | :--- |
| `Vox2Tract-Lite` | **Vox2Tract-Lite XL (M33)** | 独自学習・WavLM 不要蒸留 33D 逆推定 | 12.04 M | 23.17 MiB | 16 kHz 音声 → 50 Hz 33 次元 M33 軌跡（独立舌根 `TRX/TRY`・喉頭高 `LH`）＆65 管断面積；全子音調音位置 `0.9315`・破裂音 `0.9820`・軟口蓋音 `0.9391`・`dev R² 0.7307`・`EMA JA PCC 0.5112`・`EGG AUC 0.7711` |
| `Vox2Align-Lite v2` | **Vox2Align-M33 v3_robust (252 IPA)** | 独自学習・10 層 Conformer 252 精密 IPA ルーター | 19.29 M | 37.10 MiB | 252 記号精密 IPA アライメント；誘導 `82.07%` / 自動 `81.91%`・TIMIT MAE `7.99 ms`・中国語 `8.76 ms`・`-36 dB` 誤検出率 `0.00365`・CPU 3 秒 `33.99 ms` |
| `Tract2Vox-Lite` | **Tract2Vox-Lite V5-Hybrid-TD-FIR 24k** | 独自学習・24 kHz 100 Hz Vocos＋因果最小位相 FIR ボコーダー | 22.75 M | 43.57 MiB | 33 次元声道／声門軌跡＋512 次元話者埋め込み＋時間領域最小位相 FIR（`fir_len=384`）→ 24 kHz 広帯域音声；JVS `Mel24 0.5088`・`WavLM-L24 0.9086`・5 曲閉ループ `PESQ 1.819`・E2E CPU `109.97 ms` |
| `Vox2Spk-Lite` | **Vox2Spk-v3.1** | 独自学習・発声タイプ／DPDF 不変 ECAPA-TDNN | 4.60 M | 8.79 MiB | 通常発声・ファルセット・ささやき・きしみ声および DPDFNet 雑音抑圧前後で不変な 512 次元話者ベクトル；`EER 3.03%`・`DPDF EER 0.00%` |
| `IPA2Tract-Lite` | **IPA2Tract-Lite v4 (M33)** | 独自学習・108D 位相＋3 次 qTA＋Conformer | 11.11 M | 21.35 MiB | 32 次元精密 IPA 素性＋4 次元破裂音位相＋252 記号構形バンク＋12 種ふるえ音アンカー → 33 次元動的軌跡；`val MAE33 0.06918`・閉鎖区間 `0.1913 cm²`・中古疑母 `[ŋa]` `0.0294 cm²` |
| `Text2Prosody-Lite` | **Text2Prosody-Lite v3** | 独自学習・8 言語スロット Conformer 韻律予測 | 6.37 M | 12.31 MiB | 中／英／日／韓／アラビア／ペルシア／精密 `[IPA]`（長音 `is_long` 含む）の持続時間・相対半音 F0・ポーズ予測；日本語 `18.63 ms (r=0.8526)`・中国語 `22.30 ms (r=0.7865)`・韓国語 AP `r=0.5643` |
| `Tract2Area-Proxy` | **Tract2Area-Proxy v2** | 独自学習・百万構形 20D→6+50 管物理代理 | 1.51 M | 2.91 MiB | 20 次元声道から 6 領域最小断面積と 50 管断面積を高速推定する物理ガード；`6 領域 R² = 0.99805`・狭窄領域 `MAE 0.00975 cm²`（サブ平方ミリ精度） |
| `DPDFNet` | **DPDFNet2 48 kHz HR**（外部 OSS） | サードパーティ製 OSS（[ceva-ip/DPDFNet](https://github.com/ceva-ip/DPDFNet)、Apache-2.0） | 2.58 M | 10.01 MiB | 48 kHz 広帯域雑音抑圧。高域摩擦音や破裂音の過渡成分を損なわず背景雑音を除去 |
| `SwiftF0` | **SwiftF0 0.3.0**（外部 OSS） | サードパーティ製 OSS（[lars76/swift-f0](https://github.com/lars76/swift-f0)、MIT） | 0.03 M | 0.13 MiB | 50 Hz 基本周波数追跡前処理。WideF0 線形予測残差外挿と連携し `20–1200 Hz` を網羅 |

### ローカル 9 モデルホットプラグ行列・構造図・評価ベンチマーク

ワークベンチ内には完全な**技術レポート**ビュー（インタラクティブ SVG 構造図 5 枚、次元別 PCC、50 文オフライン Whisper Large-v3-Turbo ASR 可読性ゲート、Text2Prosody 精度、USC-TIMIT 実話者 EMA ブラインド評価レーダーチャート）および設定画面の**リアルタイム 9 モデル ONNX ホットプラグ行列**を内蔵しています。

![オンデバイス軽量 9 モデル ONNX マトリクス](./docs/media/screenshots/10-settings-models.webp)

![M33 Core 2.2 ニューラル構成と規模比較](./docs/media/screenshots/08-model-report.webp)

<details>
<summary><strong>展開して表示：M33 33 次元物理制御空間と 14 次元発声ミキサー契約仕様</strong></summary>

- **20 次元ネイティブ R21 声道パラメータ（添字 `0..19`）**：`HX`（舌骨前後 `0..1`）、`HY`（舌骨上下 `-6.0..-3.5 cm`）、`JX` / `JA`（下顎前突 `-0.5..0 cm`・開口度 `-7..0°`）、`LP` / `LD`（口唇突出 `-1..1`・開口幅 `-2..4 cm`）、`VS` / `VO`（軟口蓋形状 `0..1`・鼻咽腔口開度 `-0.1..1.5`）、`TCX` / `TCY`（舌体中心前後／上下）、`TTX` / `TTY`（舌尖前後／上下）、`TBX` / `TBY`（舌端前後／上下）、`TS1` / `TS2` / `TS3`（舌側縁 3 区間高）、**`TRX` / `TRY`（独立舌根前後 `-4..2 cm`・上下 `-6..0 cm`）**、**`LH`（独立喉頭高 `-1..1 cm`）**。
- **13 次元ネイティブ G2019 声門・音源力学パラメータ（添字 `20..32`）**：`PR`（声門下圧：UI は `0–1600 Pa` に統一、ネイティブ境界のみで `dPa = Pa × 10` 変換）、`XB` / `XT`（声帯下縁／上縁静止変位 `-0.05..0.30 cm`）、`CA`（後声門裂面積 `-0.25..0.25 cm²`）、`LAG`（上下縁粘膜波位相差 `0..3.1415 rad`）、`RA`（周期振動振幅 `-1..1`、`<= 0` は無声／ささやき）、`FL`（低周波自然フラッター `0–100%`）、**`DP`（規則的二重パルス `0..1`、副高調波きしみ）**、**`SKEW`（声門閉鎖非対称度 `-0.5..0.5`）**、**`REG`（声帯厚薄・声区 `0..1`、地声〜ファルセット）**、**`ASP_G`（独立気息乱流雑音 `0..1`）**、**`ASP_TILT`（気息雑音スペクトル傾斜 `-1..1`）**、`SHIM`（直交ランダム振幅揺らぎ `0–100%`）。
- **発声ミキサー 14 次元制御ベクトル**：音源 13 次元（`20..32`）＋独立喉頭高 `LH`（`19`）で構成され、広帯域 `F0`（解析 `WideF0` は `20–1200 Hz`、v1.0.1 ニューラルボコーダー拡張は最大 `3200 Hz` および `< 80 Hz` きしみ声話者音色保持に対応；VTL 2.4 物理声門は固有の `40–600 Hz` 境界を保持）と連動します。
- **フレームレートとサンプル格子**：解析・ニューラル制御は `50 Hz`（20 ms ステップ）、物理声道計算は `200 Hz`（5 ms = `240` サンプル @ 48 kHz）、M33 ニューラルボコーダーは `24 kHz` 出力を `48,000 Hz` 整数タイムラインに厳密同期させます。

</details>

### 研究透明性の 6 原則

1. 制御基本周波数（`F0_ctl`）と出力音声の実測基本周波数は常に分離表示し、混同しません。
2. 声道伝達関数 `H(f)` の極周波数と出力音声の LPC / Burg 実測フォルマントは明確に区別します。
3. 声道動的再構築の軌跡は解剖学的制約を満たすモデル推定候補解であり、EMA / rtMRI の直接計測値と同義ではありません。
4. 60 fps の視覚補間フレームと 50 Hz / 200 Hz のネイティブ制御フレームを厳密に区別します。
5. VTL 2.4 物理音響合成と `Tract2Vox-Lite` ニューラルボコーダー出力には常に独立した由来標識を保持します。
6. 局所区間試聴は声道モデルの残留状態を初期化するものであり、文全体連続レンダリングとは区別されます。

### Core 2.2 (M33) の客観評価向上と適用限界

- **主な客観評価の向上**：実話者 IPA 213 録音の閉ループ評価において、軟口蓋音の調音位置精度が Core 1.0 の `0.3000` から `0.8333` へ、口蓋垂音が `0.4286` から `0.8571` へ向上。外部ブラインド評価の USC-TIMIT 子音 9-DOF 舌位相関は `0.6081`、UCLA EGG 周期倍増 ROC-AUC は `0.7711` に到達しました。VCV 無声無気破裂音 `[apa / ata / aka]` のアライメント事後確率は `0.560 / 0.026 / 0.875` から `0.955 / 0.875 / 0.942` へ改善し、中古疑母 `[ŋa]` の語頭舌背最小断面積は `0.0294 cm²` まで緻密化。TIMIT 境界 MAE は `7.99 ms`（中国語 `8.76 ms`）、3 秒音声の純 CPU 逆推定は `27.32 ms`、エンドツーエンド再合成は `109.97 ms`（RTF `0.0367`）です。
- **既定目標に僅差で届かなかった 2 指標（62 項目中 60 項目達成）**：① 実話者 EGG VoQS 9 録音の閉ループ絶対スペクトル距離は `16.77 dB`（目標比 `+0.26 dB`。主因は全体音圧の `+0.88 dB` 上昇であり、レベル正規化後のスペクトル包絡誤差は `11.82 dB` で Core 1.0 の `11.85 dB` を上回ります）；② ホールドアウト 15 話者の JVS 日本語語中 `/ɡ/` 鼻濁音（bidakuon）再現率は `0.5419`（目標 `0.60` 未満、`[ɣ / ɰ]` 誤検出はゼロ。現代東京方言における `/ɡ/` と `[ŋ]` の揺れを反映しています）。
- **物理モデルの適用範囲**：合成・逆推定パイプラインは現在、肺気流呼気音のみを対象としています（吸着音・入破音などの非肺気流音は記号・メタデータ層での互換対応）。一部の弱い無声摩擦音（`[θ / x / h]`）は破裂音に比べフレーム事後確率が低くなる傾向があります。`600–3200 Hz` 広帯域高音および `< 80 Hz` 極低域きしみ声はプローブ包絡に基づく物理外挿であり、現時点の評価は客観的な音響・生理指標に基づくもので、大規模な外部主観 MOS 聴取評価は未実施です。

---

## 外観システム・三言語対応・AI アシスタント連携

### サーフェス体系：8 スタイル × 12 背景 × 30 配色パレット × ライト／ダーク

CSS デザイントークンと専用サーフェステクスチャ（`surface-art`）で構築され、**ソフトニューモーフィズム（既定）・ソフトクレイ・リキッドガラス・ミニマル計器・Material 3・スイスグリッド・バウハウス・ソフトブルータル**の 8 スタイルと、**5 種の幾何背景＋7 組の昼夜ソフト壁紙**、**30 配色パレット**、日本語／中国語／欧文フォントスタック、五度式声調専用フォント、カスタムアプリアイコン（Tauri デスクトップ版のタスクバーアイコンにも自動連動）、昼夜各 5 件のユーザー配色保存に対応します。

![設定画面の外観とタイポグラフィ（8 スタイル・30 パレット）](./docs/media/screenshots/15-appearance-skins.webp)

### 全工程の三言語対応（簡体字中国語 / English / 日本語）

公式サイト・謝辞ページ・GitHub ドキュメント・独立 2D/3D 声道ビューポート・Web／Windows デスクトップワークベンチのすべてで **簡体字中国語（`zh-CN`）・English（`en`）・日本語（`ja`）** の三言語に同時対応しています。専門用語は [docs/i18n-glossary.md](./docs/i18n-glossary.md)（国際音声学会 *Handbook of the IPA*・VoQS・日本音声学会 PSJ 準拠）を単一情報源とし、`localStorage` および `?lang=zh|en|ja` によってサイトとアプリ間の言語連続性を維持し、`npm run check:i18n` による自動検証ゲートを常時適用しています。

### 内蔵 AI アシスタント（BYOK および中国ミラー向けホスト型）

右上の「AI アシスタント」（ショートカット `Alt + /`）に自前 API キー（BYOK：ローカル保持と透過プロキシ、リポジトリやログへの出力ゼロ）を設定して利用できます。中国公式サイトミラーでは設定不要のレート制限付きホスト型 DeepSeek アシスタントも利用可能です。構造化ツール呼び出しと **RFC 6902** 双方向 JSON Patch コマンドバスを通じて音素編集・タイムライン調整・`compile_score` 数字譜編曲・動画編集トラック操作を支援し、すべての操作が単一ステップのアンドゥ履歴に統合されます。

---

## システム構成とモジュール別ドキュメント索引

**Headless-First（UI 非依存）**の階層設計を採用し、音響カーネル・多言語 G2P・2D/3D 声道ビューポートをフレームワークから分離再利用できる構造とし、単一コードベースで**ローカルデスクトップエンジン**・**ブラウザ単体 WebAssembly**・**Android オフライン版**を支えています。

```mermaid
flowchart TD
  subgraph FE["Frontend (Vue 3 + TypeScript + Three.js + ECharts)"]
    UI["発音エクスプローラー / 9 モジュール / 設定 / 技術レポート / 発音カード工房"]
    Store["48 kHz プロジェクト状態・コマンドバス (workbench.ts / studio-media.ts)"]
    Client["標準化モデルアダプタ (VocalEngineTransport / M27Adapter)"]
    WasmRT["ブラウザ Worker ランタイム (ONNX Runtime Web + VTL WASM)"]
  end

  subgraph Proxy["Node Proxy (server/proxy.mjs + portable.mjs + *-encoding.mjs)"]
    GuardProxy["64 MiB 上限 + ループバック Host/Origin/CSRF 検証 + トークン注入 + FFmpeg エンコード"]
  end

  subgraph Py["Python Engine (engine/, 開発 8765 / ポータブル動的ポート)"]
    Validator["統一単位・範囲外拒否ガード (engine/validation.py)"]
    VtlPool["VTL 2.4 スコープ貸出プール (engine/dense_channel.py)"]
    OnnxPool["純 ONNX Runtime M33 ホットプラグ管理 (9 コアスロット)"]
  end

  UI --> Store --> Client
  Client -->|デスクトップ / ローカル開発| GuardProxy --> Validator
  Client -->|静的 Web 版| WasmRT
  Validator --> VtlPool
  Validator --> OnnxPool
```

<details>
<summary><strong>展開して表示：リポジトリ構造と 4 つの主要独立パッケージ</strong></summary>

```text
VoxFigura/
├── src/                         # Vue 3 + TypeScript ワークベンチ UI・状態管理・三言語 i18n
│   ├── assets/surface-art/      # 8 スタイル専用サーフェステクスチャ
│   ├── components/              # 研究モジュール、14D M33 声門ダイアログ、編曲／動画編集、発音カード工房、AI アシスタント
│   ├── data/                    # 33D/27D・32D IPA 契約、ブラウザ推論 Worker、149 件 GB/T 7714 文献データ
│   ├── editions/                # 単一オープンソース版エントリ (@vocalcut/edition: public)
│   ├── i18n/                    # zh-CN / en / ja ワークベンチ辞書と動的切替
│   ├── styles/                  # CSS トークン真源、8 スキン、30 パレット、テーマ・壁紙
│   └── views/                   # ホーム、発音エクスプローラー、情報、ガイド、技術レポート、設定
├── packages/
│   ├── core-ts/                 # @vocalcut/core：48 kHz 整数サンプル、qTA、プリビート、VoQS、TextGrid、RFC 6902
│   ├── g2p-ts/                  # @vocalcut/g2p：普通話 10 方式、歴史中国語 20 方式 (mc-qieyun-v1)、方言 (sinitic-dialects-v1)、韓国語 (ko-mfa-v2)、CMUdict、日本語アクセント、5 種数字譜 DSL
│   ├── vocal-tract-view/        # フレームワーク非依存 2D/3D 声道ビューポート (mountVocalTract + demo.html + 三言語ラベル)
│   └── model-adapters/          # @vocalcut/model-adapters：VocalEngineTransport と M27Adapter
├── server/                      # Node ローカルプロキシ (認証、タイムアウト階層、FFmpeg 書き出し、ポータブル入口)
├── engine/                      # Python ローカル物理・ONNX 推論サーバ (VTL 2.4 + M33 24 kHz 9 モデルホットプラグ)
├── src-tauri/                   # Tauri 2 (WebView2) Windows x64 単一ファイルデスクトップシェル (Job Object 自動終了)
├── website/                     # 三言語公式サイト、謝辞ページ、デモメディア、『離騒』『詩経』企画
├── public/                      # 静的アセット (PTBIPAPlus / Doulos SIL / 五度声調フォント、JD2 資産、辞書断片、MediaPipe WASM)
├── scripts/                     # エンジン起動、三言語・公開ガード検証、辞書構築、Windows ポータブル EXE パッケージ化
└── docs/                        # アーキテクチャ、コーディング規約、三言語用語集、仕様書、スクリーンショット
```

</details>

各サブモジュールの開発者向け README および設計仕様書は以下をご参照ください。

### サブモジュール別ドキュメント（Module READMEs）
- [packages/core-ts/README.md](./packages/core-ts/README.md) — `@vocalcut/core`：48 kHz 整数サンプル、qTA、子音先取り配置、`retime()`、RFC 6902 コマンドバス
- [packages/g2p-ts/README.md](./packages/g2p-ts/README.md) — `@vocalcut/g2p`：普通話 10 方式、歴史中国語 20 方式（`mc-qieyun-v1`）、諸方言（`sinitic-dialects-v1`）、CMUdict、韓国語 `ko-mfa-v2`、日本語アクセント `ja-accent-v1`、広東語、スペイン語、数字譜パーサ
- [packages/vocal-tract-view/README.md](./packages/vocal-tract-view/README.md) — `@vocalcut/vocal-tract-view`：フレームワーク非依存 2D/3D 声道ビューポート（`demo.html`・`manifest.json`・三言語ラベル付き）
- [packages/model-adapters/README.md](./packages/model-adapters/README.md) — `@vocalcut/model-adapters`：`VocalEngineTransport` / `M27Adapter` 二系統トランスポートと範囲外ガード
- [engine/README.md](./engine/README.md) — Python 3.11 ローカル VTL 2.4 + VoxFigura Core 2.2（M33 · V5-Hybrid-TD-FIR 24 kHz）9 スロット ONNX 推論サーバ
- [server/README.md](./server/README.md) — Node.js プロキシ、FFmpeg エンコード、ポータブルサーバ、ホスト型 AI リレー（`hosted-ai.mjs`）
- [src-tauri/README.md](./src-tauri/README.md) — Tauri 2（WebView2）Windows x64 単一ファイル自己展開デスクトップランチャー
- [scripts/README.md](./scripts/README.md) — オープンソース版ビルド、三言語検証、公開ガード、Web モデルロック検証、ポータブル EXE 梱包スクリプト

### 設計仕様・コントリビューション・コンプライアンス文書
- コントリビューション指針・三言語用語集：[CONTRIBUTING.md](./CONTRIBUTING.md) · [docs/i18n-glossary.md](./docs/i18n-glossary.md)
- アーキテクチャと契約仕様：[docs/ARCHITECTURE.md](./docs/ARCHITECTURE.md) · [docs/CODING_STANDARDS.md](./docs/CODING_STANDARDS.md) · [docs/MODEL_INTERFACE_SPEC.md](./docs/MODEL_INTERFACE_SPEC.md)
- Web／デスクトップ同等性・再現ガイド：[docs/browser-desktop-parity.md](./docs/browser-desktop-parity.md) · [docs/OPEN_SOURCE_REPRODUCIBILITY_GUIDE.md](./docs/OPEN_SOURCE_REPRODUCIBILITY_GUIDE.md)
- Windows 単一ファイル梱包仕様：[docs/PACKAGING_WINDOWS.md](./docs/PACKAGING_WINDOWS.md)
- オープンソース帰属・開示文書：[DISCLOSURE.md](./DISCLOSURE.md) · [THIRD_PARTY.md](./THIRD_PARTY.md)

---

## クイックスタートとマルチプラットフォーム導入

### 方法 1：Windows x64 単一ファイル・ポータブルデスクトップ版（v1.1.7）

**Tauri 2（WebView2）＋組込み Python 3.11＋Node＋7zr LZMA2** で構成された単一実行ファイルです。`.exe` をダブルクリックするだけで独立デスクトップウィンドウが起動し（初回のみ `%LOCALAPPDATA%/VoxFigura/Portable` へ自動展開、バックエンド端末を非表示、三言語即時切替、テーマ配色に応じたタスクバーアイコン同期、ウィンドウ終了／異常終了時の Windows Job Object `KILL_ON_JOB_CLOSE` による子プロセス自動回収）、VTL 2.4、Core 2.2 全 9 スロット ONNX モデル、実録音ライブラリ、FFmpeg 書き出し、ローカル『漢字音典』`APK / DB` 読み取り専用マウント、および UI からのワンクリック `SenseVoice-Small` オフライン文字起こし導入に対応します。

- **直接ダウンロード（v1.1.7）**：[公式高速ミラー（`325,330,601` B · `310.26 MiB`）](https://www.phonetictoolbox.com/voxfigura/downloads/VoxFigura-public-1.1.7-win-x64-cpu-api-local.exe) · [GitHub Releases](https://github.com/Nephelium/VoxFigura/releases)
- **実行ファイル SHA-256**：`5c14f443fd3ed4b8d13615c53ef81f21dc5aa982cb13dd6222fece3939588b04`

ソースから単一ファイル版をビルドする場合（Rust / MSVC ツールチェーンと `scripts/portable/inputs.lock.json` 固定入力が必要）：

```bash
npm run portable:public
```

### 方法 2：Android オフラインクライアント（v1.1.9）

モバイル・タブレット向けネイティブ版（Android 8.0+、ARM64 / x86_64）で、上流 v1.1.6 と機能同期しています。フルオフライン版は全 9 個の Core 2.2 モデル、自動舒入声等長モード・有気音明瞭化・閉鎖音境界ドラッグ編集、歴史中国語 21 体系（Polyhedron 2014/2022）と簡繁・異体字検索補完、欠損音声スキップ書き出し＆ポスター題名クリック編集、編曲ピアノロール＆モニター総音量、`60%–130%` 手動スケーリング、Kotlin Float64 による 200 Hz 解剖学的視覚声道リターゲット、多声部合唱ポスター、Android ネイティブ MediaCodec（H.264 ハードウェア支援＋AAC-LC）による Fast-Start 1080p MP4・動的発音カード・M4A 書き出し、固定ループバックポートと永続辞書バックアップ、旧版システム WebView 向け ES5 互換ポリフィル、組込み FTS5 SQLite、ネイティブ C++ VTL 2.4 幾何エンジン、縦横／タブレット対応、長時間書き出し時のスリープ防止、内蔵自動アップデートを備えています。

- **直接ダウンロード（v1.1.9）**：[フルオフライン APK](https://www.phonetictoolbox.com/voxfigura/downloads/VoxFigura-android-1.1.9-offlineFull-release.apk) · [軽量オンデマンド版 APK](https://www.phonetictoolbox.com/voxfigura/downloads/VoxFigura-android-1.1.9-lite-release.apk) · [Nephelium/VoxFigura-Android Releases](https://github.com/Nephelium/VoxFigura-Android/releases)

### 方法 3：ソースからのローカルフルスタック開発起動

**動作要件**：
- **Node.js** `>= 20`（22 LTS または 24 推奨）
- **Python** `3.11`（ローカル物理・ONNX エンジン実行に `numpy`・`scipy`・`onnxruntime`・`soundfile`・`pillow` が必要）
- **任意ネイティブ／モデル資産**：オープンソース境界方針により、大容量 `.onnx` 重み・VTL `.dll` バイナリ・個人参照録音は Git ソースへ直接格納していません。`engine/model_bundle/` と `engine/vtl_native/native/` に配置するか、起動後に「設定 → 音響エンジンとモデル」からフォルダ読込／モデル差替でホットマウントしてください。

```bash
# 1. リポジトリを取得してフロントエンド依存をインストール
git clone https://github.com/Nephelium/VoxFigura.git
cd VoxFigura
npm install

# 2. Python ローカル物理・ONNX 推論エンジンを起動（ポート 8765）
npm run engine

# 3. 別ターミナルで Node.js ローカルプロキシを起動（ポート 3001）
npm run server

# 4. 別ターミナルで Vite 開発サーバを起動（既定 http://127.0.0.1:5173/）
npm run dev
```

純ブラウザ WebAssembly / Web ONNX 版のみを試す場合は、手順 2・3 を省略し `npm run dev:web` を実行してください。

### 主なビルド・検証コマンド

```bash
# TypeScript 型チェック・Vitest 単体テスト・三言語整合チェック・公開ガード検証
npm run typecheck
npm test
npm run check:i18n
npm run check:publish-guard

# Node プロキシ／Python エンジン不要の純ブラウザ版ローカル起動
npm run dev:web

# 公式サイトおよび GitHub Pages 向け標準静的 Web 版ビルド（dist-public/ へ出力）
npm run build

# 自前ホストのローカルエンジン接続用フロントエンドビルド（dist-public-engine/ へ出力）
npm run build:engine

# Python エンジン単体テスト
python -B -m unittest discover -s engine/tests
```

### ローカル環境でのフルモデル静的 Web 版プレビュー

モデルレジストリ・凍結済み重み・参照ライブラリ・デスクトップ Python 環境が揃っている場合、以下の PowerShell コマンドで派生アセットを生成し、ブラウザ単体推論を検証できます（閲覧側に Python は不要です）。

```powershell
python -B -X utf8 scripts/prepare-browser-measurements.py
python -B -X utf8 scripts/prepare-browser-ipa-reference.py
$env:VITE_BASE_URL='/VoxFigura/'
npm run build:web:local
npx vite preview --mode web-local --host 127.0.0.1 --port 4327 --strictPort
```

`http://127.0.0.1:4327/VoxFigura/` を開きます。静的版を自前ホストする際は、マルチスレッド WASM 有効化のため `Cross-Origin-Opener-Policy: same-origin` および `Cross-Origin-Embedder-Policy: credentialless` ヘッダ設定を推奨します（GitHub Pages では初回アクセス時に同一オリジン Service Worker が自動で 1 回リロードしてマルチスレッドを有効化し、非対応環境では自動的にシングルスレッドへフォールバックします）。`.cache/web-local/` 配下の生成物はローカル専用です。

### 方法 4：マルチプラットフォーム導入比較

フロントエンド（Vue 3 + Three.js + ECharts + MediaPipe WASM + ONNX Runtime Web）とバックエンド推論エンジンが疎結合であるため、`.github/workflows/pages.yml` と `VITE_BASE_URL` によりクラウド静的配信・デスクトップ・Android で同一体験を展開できます。

| 導入形態 | エンジンと実行基盤 | すぐに使える主な機能 | アクセス先 |
| :--- | :--- | :--- | :--- |
| **公式サイト・中国オンラインミラー** | **標準静的 Web 版**（ブラウザ Pyodide VTL 2.4 WASM + 9 スロット Core 2.2 M33 24 kHz Web ONNX）＋レート制限付きホスト AI＋三言語サイト＆謝辞ページ | 発音エクスプローラー（PDF / Word / Excel / Wiktionary）、『漢字音典』地点別取得＆2.1 万字上古音規則生成器、24 kHz ストリーミング合成（`600–3200 Hz`・`< 80 Hz` 拡張）、33D 逆推定、IPA 表、コンティニュアム、数字譜編曲、ブラウザ単体 PNG / GIF / MP4 カード＆動画書き出し | [公式サイト](https://www.phonetictoolbox.com/voxfigura/) · [オンライン版 (CN)](https://www.phonetictoolbox.com/voxfigura/app/) · [謝辞・参考文献](https://www.phonetictoolbox.com/voxfigura/credits/) |
| **GitHub Pages グローバルミラー** | **同源の標準静的 Web 版**（`.github/workflows/pages.yml` が `check:i18n` 検証後に `website/`＋`npm run build` を `VITE_BASE_URL=/VoxFigura/app/` へ自動配信） | 中国ミラーと同一機能かつ三言語静的ルート（`/en/`・`/ja/`・`/credits/`）同期；初回訪問時にマルチスレッド WASM と IndexedDB キャッシュを自動有効化 | [GitHub Pages 公式サイト](https://nephelium.github.io/VoxFigura/) · [GitHub Pages アプリ](https://nephelium.github.io/VoxFigura/app/) · [謝辞・参考文献](https://nephelium.github.io/VoxFigura/credits/) |
| **Windows 単一ファイルデスクトップ版 (v1.1.7)** | **完全オンデバイスエンジン**（Tauri 2 WebView2 + Job Object + Node + Python 3.11 + **M33 24 kHz 9 モデル ONNX** + FFmpeg） | 100% フル機能：24 kHz V5-Hybrid-TD-FIR 合成、252 記号精密＆純音素アライメント、14D VoQS ミキサー、ローカル『漢字音典』`APK / DB` マウント、オンデマンド `SenseVoice-Small` 文字起こし、1080p MP4 / GIF / FLAC 書き出し | [EXE をダウンロード](https://www.phonetictoolbox.com/voxfigura/downloads/VoxFigura-public-1.1.7-win-x64-cpu-api-local.exe) · `npm run portable:public` |
| **Android オフラインクライアント (v1.1.9)** | **モバイルネイティブオフライン版**（Android 8.0+・ARM64 / x86_64・全 9 Core 2.2 モデル＋MediaCodec H.264/AAC MP4＋FTS5 SQLite＋ネイティブ C++ VTL 2.4） | v1.1.6 自動舒入声等長・閉鎖音境界編集・歴史中国語 21 体系・欠損音声スキップ書き出し同期、視覚声道リターゲット＆多声部合唱ポスター、永続辞書バックアップ、ハードウェア 1080p MP4/M4A 書き出し＆自動更新 | [フルオフライン APK](https://www.phonetictoolbox.com/voxfigura/downloads/VoxFigura-android-1.1.9-offlineFull-release.apk) · [Android Releases](https://github.com/Nephelium/VoxFigura-Android/releases) |
| **Linux / 自前ホストソース運用** | Vue 3 フロントエンド＋Node プロキシ＋Python ONNX エンジン | 大学音声学研究室ワークステーションや授業用サーバでの集中運用に最適 | [server/README.md](./server/README.md) · [engine/README.md](./engine/README.md) |

---

## 姉妹エコシステム：PhoneticToolbox v3

**PhoneticToolbox** は同一作者によるデスクトップ実験音声学プラットフォーム（Vue 3 + PyQt6 / Qt WebEngine、GPL-3.0-or-later）であり、録音収録、EGG 喉頭電図解析、Klatt 合成、バッチ音響特徴抽出、MFA 自動アライメント、論文精読、中国方言地図など 19 の研究ツールを統合しています。VoxFigura はその国際音声記号表 Plus 体系、多言語表記スキーム、2D/3D 声道コンポーネントおよび `PTBIPAPlus` フォントを受け継いでいます。

- 公式サイト：https://www.phonetictoolbox.com/
- オープンソースリポジトリ：https://github.com/Nephelium/PhoneticToolbox

---

## オープンソースライセンスと学術的謝辞

- **中核ワークベンチおよび独立パッケージ**：[GPL-3.0-or-later](./LICENSE) ライセンスで公開されています。
- **音声記号・UI フォント**：`PTBIPAPlus`・`Doulos SIL`・`Noto Sans/Serif SC`・`Inter`・`Lora`・`JetBrains Mono` はいずれも SIL OFL 1.1 に従い元のライセンス文書を同梱して配布されます。
- **上流研究・オープンソースへの謝辞**：本プロジェクトは **VocalTractLab 2.4**（Peter Birkholz ら）、**PhoneticToolbox v3**（井立文 / Liwen Jing）、Ball / Esling / Dickson (2018) **VoQS** 体系、Prom-on et al. (2009) **qTA** モデル、Praat / Parselmouth、CHIMERA、SwiftF0、DPDFNet2、MediaPipe、SenseVoice-Small、`pdf.js`、Three.js、Apache ECharts、Salamander Grand Piano v3、STK、CMUdict、Open JTalk / NAIST-JDIC、Rime Cantonese、Unicode Unihan などのオープンソースソフトウェアおよび公開コーパスを基盤として構築され、**[『漢字音典』（osfans/MCPDict）](https://github.com/osfans/MCPDict)** にはユーザー端末側での直接取得またはローカル読み取り専用マウントのみを行うゼロ同梱ブリッジ互換を提供しています（リポジトリ本体には一切同梱・ホストしません）。ワークベンチ内には検索・ワンクリックコピー可能な **149 件**の GB/T 7714 学術文献およびオープンソース謝辞一覧を収録し、公式オンライン**謝辞・参考文献ページ**（[公式サイトミラー](https://www.phonetictoolbox.com/voxfigura/credits/) · [GitHub Pages ミラー](https://nephelium.github.io/VoxFigura/credits/)）でも公開しています。サードパーティのライセンス境界と開示事項の詳細は [THIRD_PARTY.md](./THIRD_PARTY.md) および [DISCLOSURE.md](./DISCLOSURE.md) をご覧ください。

### 引用方法

授業・論文・知覚実験などで VoxFigura をご利用の際は、以下の書誌情報での引用をご検討ください。

```bibtex
@software{jing2026voxfigura,
  author  = {Jing, Liwen},
  title   = {VoxFigura: A Physical Vocal-Tract-Driven Workbench for Experimental Phonetics, Articulation Inversion, and Vocal Synthesis},
  year    = {2026},
  version = {1.1.7},
  url     = {https://github.com/Nephelium/VoxFigura},
  license = {GPL-3.0-or-later}
}
```

---

## お問い合わせ・コミュニティ

- **メール**：[jinglw3@mail2.sysu.edu.cn](mailto:jinglw3@mail2.sysu.edu.cn)
- **QQ コミュニティグループ**：`PhoneticToolbox & VoxFigura`（グループ番号：`698116028`）
