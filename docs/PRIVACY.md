# Privacy Policy & Open-Source Notices

This document describes the privacy policy, local storage behavior, and open-source licensing notices for **ALP (Auto Lyrics Player)**.

---

## Privacy Policy

**ALP (Auto Lyrics Player)** is designed as a **local-first, privacy-respecting** desktop application:

- **No Telemetry or Tracking:** ALP does not collect telemetry, analytics, usage statistics, or crash reports.
- **Offline Default Processing:** Audio playback, local Whisper transcription, and local DTW forced alignment run entirely offline on the user's device. No audio or lyrics data is transmitted externally by default. ALP also loads **no external web fonts or CDN assets** (enforced by local-only `style-src 'self' 'unsafe-inline'` and `font-src 'self' data:` Content Security Policy); font presets rely on locally installed fonts with Windows system fallbacks.
- **Optional User-Initiated Network Requests:** Network access occurs only for explicitly user-initiated or user-configurable features:
  1. **Online Official Lyrics Lookup (LRCLIB):** When enabled in settings (default on; can be turned off for strict offline use), ALP queries track metadata (title, artist, album, duration) against `lrclib.net` to retrieve public plain/synced lyrics. No audio files are uploaded.
  2. **Cloud AI Transcription / Lyrics Alignment (Google Gemini API):** Only triggered if the user voluntarily enters their own Gemini API key in Settings and selects Gemini STT or runs AI Lyrics Alignment.
  3. **Optional Model & Runtime Downloads:** Downloading local Whisper models (Hugging Face), vocal separation models, or the optional NVIDIA CUDA runtime pack (GitHub Releases) only happens when explicitly requested by the user in Settings or onboarding. Downloads enforce HTTPS; the optional CUDA runtime pack is verified against `SHA256SUMS.txt` and extracted safely using a whitelisted runtime DLL filter.
- **Local Storage:** Settings, lyrics cache, downloaded models, and API keys (if configured) are stored locally under the user's OS application data folder (`%APPDATA%\auto-lyrics-player`).
- **Contact / Repository:** For privacy inquiries or bug reports, please open an issue at [chaanheeLEE/AutoLyricsMusicPlayer Issues](https://github.com/chaanheeLEE/AutoLyricsMusicPlayer/issues).

---

## License & Third-Party Open-Source Notices

- **ALP Source Code:** Licensed under the **GNU General Public License v3.0 (GPL-3.0)**. See [LICENSE](../LICENSE) for the full text.
- **Key Open-Source Components:**
  - **Electron** — MIT License
  - **faster-whisper / CTranslate2** — MIT License
  - **FFmpeg (`GyanD/codexffmpeg` essentials build)** — GNU General Public License v3.0 ([FFmpeg Source & License](https://ffmpeg.org/legal.html), [GyanD/codexffmpeg](https://github.com/GyanD/codexffmpeg))
  - **UVR-MDX-NET / ONNX Runtime** — MIT License
  - **@google/genai** — Apache-2.0 License
