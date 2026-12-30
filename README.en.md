# ALP — Auto Lyrics Player

<p align="right"><a href="README.md">한국어</a> | <strong>English</strong></p>

<p align="center">
  <img src="src/assets/app.png" alt="Auto Lyrics Player App Screenshot" width="94%" />
</p>

**ALP (Auto Lyrics Player)** is a **local-first desktop music player** for Windows that automatically generates and synchronizes real-time lyrics for your local audio library using offline AI.

> **[Download Latest Windows Installer (GitHub Releases)](https://github.com/chaanheeLEE/AutoLyricsMusicPlayer/releases)** (`v1.2.0+` · No separate Python or FFmpeg installation required)
>
> `Windows 10/11 (64-bit)` · `MP3 / FLAC / WAV / M4A / OGG` · `Offline Local-First (No audio uploaded by default)`
>
> *Note: The current application UI is primarily in Korean. Multi-language (i18n) UI support is planned on the [roadmap](docs/todo.md).*
>
> *SmartScreen: Windows SmartScreen may show a warning because the installer is not yet code-signed. Click **More info → Run anyway** to proceed, and verify file integrity using the `SHA256SUMS.txt` attached to each release.*

---

## Quick Start

1. Download and install the latest `AutoLyricsPlayer Setup <version>.exe` from **[GitHub Releases](https://github.com/chaanheeLEE/AutoLyricsMusicPlayer/releases)**. On first launch, you can install the recommended local Whisper model (`Small`) or start immediately without downloading models.
2. Click **Add Music** to load local audio files (`MP3`, `FLAC`, `WAV`, `M4A`, `OGG`, etc.).
3. Click **Auto Generate Lyrics** (or **Sync Lyrics** if plain lyrics are already available). You can also enable automatic sync on track change in **Settings → AI & Speech Analysis**.

---

## Key Features

### 1. Local Forced Alignment First (No API Key Required)
- **Automatic Local Lyrics Discovery**: Loads existing lyrics in priority order: sidecar `.lrc` → embedded audio tag lyrics → sidecar `<filename>.txt`.
- **High-Precision Offline Forced Alignment**: When embedded lyrics, sidecar `.txt`, user-entered text, or official online lyrics (LRCLIB) are available, ALP aligns timestamps locally using Whisper + DTW forced alignment without requiring any cloud API key.
- **Plain Lyrics Editor Modal**: Paste or fix plain lyrics text directly in-app and re-run local sync without modifying original audio tags.

### 2. Offline & Optional Cloud Hybrid AI Transcription
- **Offline AI Transcription**: Songs without available lyrics (live recordings, indie tracks, etc.) are transcribed locally with `faster-whisper`.
- **Optional Vocal Separation**: Built-in lightweight vocal separation (`UVR-MDX-NET` ONNX) can reduce heavy instrumental backing during AI transcription (automatically bypassed during local forced alignment for speed).
- **Flexible Automation & Prefetch**: Supports manual, auto-generate, and auto-generate + AI alignment modes, plus background prefetching for the next track in the queue/shuffle deck.

### 3. Transparent Floating Lyrics & Customization
- **Always-on-Top Floating Lyrics Window**: Displays synced lyrics over other apps/games with click-through window lock, **6-position control bar placement**, **real-time preview** while adjusting settings, and customizable font family, size, opacity, colors, and alignment.
- **Dual Dark Themes & Independent Fonts**: Switch between `Lyra Lavender` (default) and `Emerald Dark`, with independent font presets or custom system fonts for the main lyrics view and floating window.

### 4. Lyrics Editor & Everyday Reliability
- **Built-in Sync Editor**: Edit per-line text/timestamps, multi-select (`Shift`/`Ctrl`) for batch sync shifts (`±0.1s`, `±0.5s`) and deletion, add/split/merge lines, undo/redo (`Ctrl+Z`/`Ctrl+Y`), and use customizable one-handed `WASD + QER` editor shortcuts (with duplicate-key conflict handling in Settings). The library shows a 4-level status chip (**`Y`** synced / **`?`** partial review / **`!`** major review / **`N`** none); tracks marked **`?`** surface a compact 1-line inline banner with an edit shortcut that jumps straight to the first flagged line. In the editor, compact line markers (`!`/`?`/`✓`) and an icon review bar (confirm + auto-jump to next flagged line, next-issue jump) promote the track to **`Y`** only once all flagged lines are resolved (deleting all existing synced lines and saving removes the cached lyrics). Auto-advance is paused while editing, and changes are auto-saved on track switch.
- **LRC/VTT Export & Tag Embedding**: Export synced lyrics as `.lrc` or `.vtt` named after the source audio file, or embed lyrics directly into `MP3`, `FLAC`, and `M4A` tags.
- **Missing File Recovery & State Persistence**: Reconnect moved or renamed tracks while preserving existing lyrics cache, and retain volume/playback state across restarts.

---

## Sync Accuracy & Performance

The built-in local forced alignment engine (based on `Whisper Small`) reduces **mean start error by ~4.5x** and runs **~2.1x faster** than the previous cloud-assisted `AI Transcription + AI Lyrics Alignment` pipeline — completely offline with zero API calls.

| Method | Mean Error (Median) | Within ±0.5s | Within ±1.0s | 6-Track Total Time | External API |
| :--- | :---: | :---: | :---: | :---: | :---: |
| **Local Forced Alignment (`Small` · Recommended)** | **`0.27s` (`0.15s`)** | **`82.8%`** | **`96.8%`** | **`60.8s` (~10s/track)** | **None (Offline)** |
| Local Forced Alignment (`Base` · Lightweight) | `0.54s` (`0.20s`) | `77.1%` | `93.7%` | `62.4s` | None (Offline) |
| Previous Pipeline (`Small` STT + Gemini Alignment) | `1.24s` (`0.30s`) | `64.3%` | `75.4%` | `128.8s` | Gemini API required |

> Measured on an internal 6-track benchmark (141 lines across Korean, English, and Japanese — including ballads, rock, long instrumental interludes, and repeated choruses) on a local NVIDIA CUDA GPU. Processing times on CPU-only machines will be longer. In `v1.2.3`, 1–2 line Lookahead Soft-Skip also recovered a 7-track real-world failure set (`Start MAE 6.018s → 0.615s`, `±1.0s 44.1% → 89.8%`, `AppWarn 7/7 → 1/7`). See [docs/sync-benchmark.md](docs/sync-benchmark.md) for per-track results and architecture decisions.

---

## Optional Enhancements

- **Cloud AI Transcription & Lyrics Alignment (`Gemini API Key`)**: Optionally provide your own Google AI Studio Gemini API key in Settings to use cloud transcription or AI lyrics alignment.
- **NVIDIA GPU Acceleration (`CUDA`)**: Optionally download the CUDA runtime pack in-app to accelerate local Whisper sync and transcription on NVIDIA GPUs (automatically falls back to CPU if unavailable).
- **Lightweight Installer**: Large AI models and CUDA runtime packs are not forced into the base installer; users can download, cancel, or delete them anytime in Settings.

---

## Developer Guide & Tech Stack

<details>
<summary>Expand build, test commands, and architecture overview</summary>

### Run, Verify & Build from Source
```bash
# 1. Clone and install Node dependencies
git clone https://github.com/chaanheeLEE/AutoLyricsMusicPlayer.git
cd AutoLyricsMusicPlayer
npm install

# 2. Run app / development mode (with DevTools shortcuts)
npm start
npm run dev

# 3. Static syntax & renderer global (no-undef) checks and unit/integration tests
npm run check
npm test

# 4. Sync accuracy benchmark & todo sync checks
npm run eval:sync
npm run todo:check

# 5. Production Windows build (requires Node.js 22.12+, Python 3.11 + requirements.txt)
npm run build
```

### Architecture Summary
- **Desktop / UI**: Electron (`contextIsolation: true`, `nodeIntegration: false`), Vanilla JS / HTML / CSS, shared core module (`src/shared/lyrics-core.js`), domain-split Main IPC handlers (`src/main/ipc/`).
- **Local Sync, STT & Vocal Separation**: Python `faster-whisper` (`transcribe.py` + `forced_aligner.py` DTW forced alignment, packaged via PyInstaller `--onefile`) + `UVR-MDX-NET` ONNX (`onnxruntime-directml` with CPU fallback).
- **Optional Cloud Alignment**: Google Gemini (`@google/genai`) with automatic model fallback and LIS monotonicity filtering (`src/main/helpers/lyrics-aligner.js`).
- **Verification**: Node built-in test runner (`node --test`), zero-dependency static global checker (`scripts/check-renderer-globals.js`), and quantitative sync benchmark ([docs/sync-benchmark.md](docs/sync-benchmark.md)).

</details>

---

## Documentation & Changelog
- Release History: [CHANGELOG.md](CHANGELOG.md)
- Roadmap & Backlog: [docs/todo.md](docs/todo.md)
- Architecture Overview: [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md)
- Architecture Decisions (ADR): [docs/DECISIONS.md](docs/DECISIONS.md)
- Privacy Policy & Open-Source Notices: [docs/PRIVACY.md](docs/PRIVACY.md)

---

## License & Privacy
- **License**: Distributed under the **GNU General Public License v3.0 (`GPL-3.0`)**. See [LICENSE](LICENSE) for full details.
- **Key Open-Source Components**: Electron (MIT), `faster-whisper` (MIT), `FFmpeg` ([GyanD/codexffmpeg](https://github.com/GyanD/codexffmpeg), GPL-3.0), ONNX Runtime (MIT), `@google/genai` (Apache-2.0).
- **Privacy**: ALP collects no telemetry or usage analytics and operates offline by default. External requests occur only for user-configurable LRCLIB lyrics lookup, optional user-supplied Gemini API calls, and manual model/CUDA pack downloads. See [docs/PRIVACY.md](docs/PRIVACY.md) for details.
