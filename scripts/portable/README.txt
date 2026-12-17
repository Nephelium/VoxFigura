================================================================================
VoxFigura · Windows x64 CPU Single-File Portable Edition
简体中文 / English / 日本語
================================================================================

[简体中文]

VoxFigura · Windows x64 CPU 单文件免安装版（Core 2.2 M33）

1. 启动与退出
   - 双击收到的 VoxFigura EXE。首次启动会自动准备本机运行文件，随后直接在独立桌面窗口（Tauri 2 / WebView2）中打开工作台。
   - 关闭桌面窗口即可自动结束本机代理与 Python 推理服务。
   - 本机代理默认监听 127.0.0.1:26751，本地推理引擎使用动态回环端口。
   - 可在界面顶栏随时切换简体中文 / English / 日本語界面。

2. 数据与缓存位置
   - 应用与项目数据保存在本地用户目录；移动或卸载前，请先导出工程文件（.vcproj）。
   - 同一构建的运行文件、模型覆盖与引擎缓存保存在当前账户的 %LOCALAPPDATA%\VoxFigura\Portable 目录内。

3. 内置核心能力与按需转写
   - 本包内置 VocalTractLab 2.4 物理声道引擎、九个 VoxFigura Core 2.2（M33）纯 ONNX 推理模型、参考录音库与 FFmpeg 媒体编码运行库。
   - IPA 与 VoQS 实录及内置示例采用 192 kbps MP3，试听与资料导出完整保留原有时长。
   - 录音参考文本可手动填写、在界面按需一键下载 SenseVoice-Small（int8 ONNX）离线转写，或配置自备 DeepSeek API 在线转写；按原文对齐全程使用本地模型。
   - 需要系统已安装支持 WebGL 与麦克风权限的 Microsoft Edge WebView2 运行时。在线 AI 助手功能需要网络连接及自备凭据或可用托管服务。

4. 许可与分发说明
   - 本产物用于本地验收与个人使用。部分模型权重、词表及参考录音或声纹具有分发限制。
   - 完整开源许可与第三方来源见包内 licenses 目录；公开发布或转发前须核对许可边界并通过打包验收。

--------------------------------------------------------------------------------

[English]

VoxFigura · Windows x64 CPU Single-File Portable Edition (Core 2.2 M33)

1. Launch & Shutdown
   - Double-click the VoxFigura EXE. On first launch, runtime files are extracted automatically and the standalone desktop window (Tauri 2 / WebView2) opens directly.
   - Closing the desktop window automatically terminates the local Node proxy and Python inference engine.
   - The local proxy listens on 127.0.0.1:26751 and launches the local engine on a dynamic loopback port.
   - Switch between English, Simplified Chinese, and Japanese anytime from the top bar.

2. Data & Cache Location
   - App and workspace data are stored locally in your user profile. Please export project files (.vcproj) before moving or uninstalling.
   - Extracted runtime files, model overrides, and engine caches for each build are stored under %LOCALAPPDATA%\VoxFigura\Portable.

3. Bundled Offline Stack & Optional Transcription
   - Bundles VocalTractLab 2.4, all nine VoxFigura Core 2.2 (M33) pure ONNX models, the reference recording library, and the FFmpeg media encoding runtime.
   - Built-in IPA / VoQS reference recordings and demos use 192 kbps MP3 while preserving exact original durations for audition and export.
   - Reference transcripts can be typed manually, transcribed offline via an on-demand one-click SenseVoice-Small (int8 ONNX) download, or transcribed online with a user-configured DeepSeek API key. Forced alignment runs locally.
   - Requires Microsoft Edge WebView2 with WebGL and microphone permissions. Online AI assistant features require internet access and valid credentials or an available hosted service.

4. Licensing & Redistribution
   - Local verification builds may contain model weights, lexicons, or reference recordings with redistribution restrictions.
   - See the bundled licenses directory for full license terms and third-party attributions before redistributing.

--------------------------------------------------------------------------------

[日本語]

VoxFigura · Windows x64 CPU 単一ファイル・ポータブル版（Core 2.2 M33）

1. 起動と終了
   - VoxFigura の EXE ファイルをダブルクリックすると、初回起動時にローカル実行環境が自動展開され、独立デスクトップウィンドウ（Tauri 2 / WebView2）でワークベンチが開きます。
   - デスクトップウィンドウを閉じると、ローカルプロキシおよび Python 推論エンジンも自動で終了します。
   - ローカルプロキシは 127.0.0.1:26751 で待ち受け、推論エンジンは動的ループバックポートで起動します。
   - 上部バーからいつでも 日本語 / English / 簡体字中国語 を切り替えられます。

2. データとキャッシュの保存先
   - プロジェクトおよび設定データはユーザープロファイル内にローカル保存されます。移行やアンインストール前に、必ずプロジェクトファイル（.vcproj）を書き出してください。
   - 各ビルドの展開済み実行ファイル・モデル差し替え・エンジンキャッシュは %LOCALAPPDATA%\VoxFigura\Portable に保存されます。

3. 同梱オフライン機能とオンデマンド文字起こし
   - VocalTractLab 2.4 物理声道エンジン、VoxFigura Core 2.2（M33）純 ONNX モデル全 9 種、参照録音ライブラリ、および FFmpeg メディアエンコード実行環境を同梱しています。
   - 内蔵の IPA / VoQS 参照録音およびサンプル音声は 192 kbps MP3 形式ですが、試聴および書き出し時の元音声長は厳密に保持されます。
   - 参照テキストは手動入力のほか、UI からオンデマンドで SenseVoice-Small（int8 ONNX）を取得したオフライン文字起こし、または自前 DeepSeek API キーによるオンライン文字起こしに対応しています。アライメント処理はローカルモデルで実行されます。
   - WebGL およびマイク権限に対応した Microsoft Edge WebView2 ランタイムが必要です。オンライン AI アシスタント機能にはインターネット接続と有効な認証情報または利用可能なホストサービスが必要です。

4. ライセンスと再配布について
   - ローカル検証ビルドには再配布制限のあるモデル重み・辞書・参照録音や話者データが含まれる場合があります。
   - 公開配布や転送の前に、同梱の licenses ディレクトリ内のライセンス文書と帰属情報をご確認ください。
