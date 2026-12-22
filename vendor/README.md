# 本地媒体工具链（vendor）

应用运行时不联网下载任何工具或模型。`vendor/bin/*.exe`、`vendor/whisper/models/*.bin` 等大文件因 GitHub 单文件大小限制不随 Git 仓库分发，请从 [v2.0.0 Release](https://github.com/Magical-Monster/RG/releases/tag/v2.0.0) 下载后按本文所列路径放置；小体积的 whisper.cpp 运行库仍在仓库中。

## FFmpeg / FFprobe

- 版本：FFmpeg `6.1.1-essentials_build-www.gyan.dev`（Windows x64，Gyan Doshi 构建）
- 文件：`bin/ffmpeg.exe`、`bin/ffprobe.exe`
- 下载来源：`https://registry.npmmirror.com/-/binary/ffmpeg-static/b6.1.1/`（对应 `ffmpeg-static` b6.1.1 的 `ffmpeg-win32-x64` / `ffprobe-win32-x64` 文件）
- 上游：`https://www.gyan.dev/ffmpeg/builds/`、`https://ffmpeg.org/`
- 本构建启用了 GPL 组件（包括 libx264 / libx265 等），分发时请遵守 GPL v3 及相应组件许可。
- SHA-256：
  - `ffmpeg.exe`：`04e1307997530f9cf2fe35cba2ca7e8875ca91da02f89d6c7243df819c94ad00`
  - `ffprobe.exe`：`3a7e2dc003dc2cd1472827e4c7c4f056ae1ae0ae7c5bbc580c99b49827351ba4`

## whisper.cpp

- 版本：`b5907`（Windows x64，BLAS / CPU 构建）
- 文件：`whisper/bin/Release/whisper-cli.exe` 以及同目录的 `whisper.dll`、`ggml*.dll`、`libopenblas.dll` 等运行库
- 下载来源：`https://github.com/ggml-org/whisper.cpp/releases/tag/b5907` 的 `whisper-blas-bin-x64.zip`（当时通过 `https://gh-proxy.com/` 加速）
- 上游源码：`https://github.com/ggml-org/whisper.cpp`
- 许可：MIT
- SHA-256：
  - `whisper-cli.exe`：`aa108b3ebe9e9e867c7cb9a3b99387f7269f3c4456bdcac3f27093b4d82b5c4c`

## Whisper 模型

- 文件：`whisper/models/ggml-small-q5_1.bin`（约 181 MB，内置默认模型）
- 来源：`https://huggingface.co/ggerganov/whisper.cpp/resolve/main/ggml-small-q5_1.bin`（当时通过 `https://hf-mirror.com` 下载）
- 上游：OpenAI Whisper `small` 的 whisper.cpp GGML 量化版本，MIT 许可
- SHA-256：`ae85e4a935d7a567bd102fe55afc16bb595bdb618e11b2fc7591bc08120411bb`

应用会按顺序查找 `ggml-small-q5_1.bin`、`ggml-small.bin`、`ggml-base.bin` 等模型，也可以用环境变量
`YINGJIAN_WHISPER_MODEL` 指向自定义 GGML 模型文件。
