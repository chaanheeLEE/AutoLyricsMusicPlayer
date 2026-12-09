# Code Signing Policy & Privacy Policy

This document describes the code signing, build provenance, privacy, and open-source licensing policies for **ALP (Auto Lyrics Player)**.

---

## Code Signing Policy

Free code signing for Windows releases is provided by [SignPath.io](https://signpath.io/), with certificates issued by the [SignPath Foundation](https://signpath.org/).

### Build Origin & Signed Artifacts
- **Repository:** [chaanheeLEE/AutoLyricsMusicPlayer](https://github.com/chaanheeLEE/AutoLyricsMusicPlayer)
- **Build Origin:** All signed binaries are built exclusively by automated, verifiable GitHub Actions workflows (`.github/workflows/release.yml`) from public source code in this repository. Binaries built on local developer machines are never submitted for release signing.
- **Signed Artifacts:** Official Windows installer packages (`AutoLyricsPlayer Setup <version>.exe`) published on [GitHub Releases](https://github.com/chaanheeLEE/AutoLyricsMusicPlayer/releases).
- **Bundled Third-Party Binaries:** Third-party open-source tools bundled at build time (such as `ffmpeg.exe`) are fetched from their official public releases during CI builds and are not proprietary software.

### Team Roles & Security
- **Committers & Reviewers:** `@chaanheeLEE` — maintains the codebase and reviews/merges changes via pull requests into `main`.
- **Approvers:** `@chaanheeLEE` — reviews and approves release signing requests in SignPath.
- **Account Security:** Multi-factor authentication (MFA/2FA) is enforced on both GitHub and SignPath accounts for all maintainers and approvers.

### Verification
Once a signed release is published, you can verify the signature on Windows by right-clicking the installer `.exe` → **Properties** → **Digital Signatures** and confirming the certificate chains to **SignPath Foundation**.

---

## Privacy Policy

**ALP (Auto Lyrics Player)** is designed as a **local-first, privacy-respecting** desktop application:

- **No Telemetry or Tracking:** ALP does not collect telemetry, analytics, usage statistics, or crash reports.
- **Offline Default Processing:** Audio playback, local Whisper transcription, and local DTW forced alignment run entirely offline on the user's device. No audio or lyrics data is transmitted externally by default.
- **Optional User-Initiated Network Requests:** Network access occurs only for explicitly user-initiated or user-configurable features:
  1. **Online Official Lyrics Lookup (LRCLIB):** When enabled in settings (default on; can be turned off for strict offline use), ALP queries track metadata (title, artist, album, duration) against `lrclib.net` to retrieve public plain/synced lyrics. No audio files are uploaded.
  2. **Cloud AI Transcription / Lyrics Alignment (Google Gemini API):** Only triggered if the user voluntarily enters their own Gemini API key in Settings and selects Gemini STT or runs AI Lyrics Alignment.
  3. **Optional Model & Runtime Downloads:** Downloading local Whisper models (Hugging Face), vocal separation models, or the optional NVIDIA CUDA runtime pack (GitHub Releases) only happens when explicitly requested by the user in Settings or onboarding.
- **Local Storage:** Settings, lyrics cache, downloaded models, and API keys (if configured) are stored locally under the user's OS application data folder (`%APPDATA%\auto-lyrics-player`).

---

## License & Third-Party Open-Source Notices

- **ALP Source Code:** Licensed under the **GNU General Public License v3.0 (GPL-3.0)**. See [LICENSE](../LICENSE) for the full text.
- **Key Open-Source Components:**
  - **Electron** — MIT License
  - **faster-whisper / CTranslate2** — MIT License
  - **FFmpeg (`GyanD/codexffmpeg` essentials build)** — GNU General Public License v3.0 ([FFmpeg Source & License](https://ffmpeg.org/legal.html), [GyanD/codexffmpeg](https://github.com/GyanD/codexffmpeg))
  - **UVR-MDX-NET / ONNX Runtime** — MIT License
  - **@google/genai** — Apache-2.0 License
