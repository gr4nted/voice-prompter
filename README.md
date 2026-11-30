# Voice Prompter

An open-source, local-first teleprompter that floats under your webcam and follows your voice in real time. Read your script over Zoom, Teams, Google Meet, PowerPoint, Keynote, or a browser without looking away from the camera or uploading your audio.

> **Privacy:** Audio is captured and processed **100% on-device** using `sherpa-onnx`. Nothing is uploaded, no account is required, and your scripts stay on your machine as plain `.txt`/`.md` files. See [docs/privacy-and-presenting.md](docs/privacy-and-presenting.md).

## What works

| Part | State |
| --- | --- |
| Script parsing, number normalisation, fuzzy alignment (`engine/`) | Built. 35 automated tests pass, including number/year/currency expansion and noisy-reading simulations. |
| Overlay UI (`app/src`) | Built. Scrolling highlight, multi-word token spans, font size, opacity, mirror mode, click-to-resync, fixed-WPM fallback, and multi-script library with `.txt`/`.md` import & export. |
| Floating desktop shell (`app/src-tauri`) | Built with Tauri v2. Frameless, transparent, always-on-top (including over macOS fullscreen Spaces), click-through with lockout guard, screen-capture hiding toggle, microphone selector, and customizable global hotkeys. |
| On-device speech recognition (`app/src-tauri/src/audio.rs`, `speech/`) | Built with `cpal` + streaming `sherpa-onnx` (Zipformer int8). Downloads the ~74 MB English model once into local app data on first Start, then runs 100% offline. |
| Local-first storage (`app/src-tauri/src/store.rs`) | Built. Plain `.txt`/`.md` scripts in `<app_data_dir>/scripts/` and `settings.json` with atomic writes. |
| CI & installers (`.github/workflows/`) | Configured for automated tests/clippy on PRs and macOS/Windows/Linux installer builds on tagged releases (`v*`). |

## How it works

```
microphone -> speech recogniser -> script aligner -> prompter core -> overlay window
                                        ^                  ^
                                   script store         hotkeys
```

1. A **recogniser** turns microphone audio into streaming words behind a swappable interface (`SpeechEngine` in Rust, `Recognizer` in TypeScript).
2. The **aligner** (`engine/src/aligner.ts`) matches the latest heard words against your script using forward-biased Smith-Waterman local alignment with fuzzy word matching and spoken number expansion (`2026` ↔ `"twenty twenty six"`, `$2,500`, `45.5%`, `1st`, `Q3`). It ignores filler words and ad-libs, jumps when you skip or restart a sentence, and holds steady on unrelated speech.
3. The **overlay** highlights the next word to say, dims words already read, and scrolls smoothly to keep your eye-line right beneath the webcam.

## Repository layout

```
engine/            Standalone zero-dependency TypeScript package: parser, number expander, aligner, tests
app/               Tauri v2 desktop app
  src/             Overlay UI (vanilla TypeScript + Vite) and recogniser adapters
  src-tauri/       Rust shell, cpal mic capture, sherpa-onnx streaming engine, plain-file store
docs/              Architecture, privacy & presenting guide, alignment benchmarking
.github/           CI, cross-platform release workflows, issue/PR templates
```

## Run from source

Prerequisites: Node 20+, Rust (`rustup`), and the [Tauri prerequisites](https://tauri.app/start/prerequisites/) for your OS (plus `libasound2-dev` on Linux).

```bash
npm install
npm test                 # engine unit & simulation tests
npm run typecheck
npm run build:ui         # build the web UI only
cargo test --manifest-path app/src-tauri/Cargo.toml

npm run dev              # run the floating desktop app
```

To try only the UI in a normal browser: `npm run dev:ui -w voice-prompter-app`, then open `http://localhost:1420` (defaults to the *simulated reader* so you can demo without a microphone).

In the desktop app, **Settings → Speech source** defaults to **On-device recogniser (`sherpa-onnx`)**. On first **Start**, it downloads the ~74 MB streaming Zipformer English model once into your local app data folder, then works completely offline.

## Hotkeys

Global shortcuts work while Zoom, Teams, PowerPoint, Keynote, or a browser has focus. Every shortcut can be rebound in **Settings**.

| Default (Win/Linux · macOS) | Action |
| --- | --- |
| `Ctrl+Alt+Space` · `Cmd+Alt+Space` | Start or pause |
| `Ctrl+Alt+Left / Right` · `Cmd+Alt+Left / Right` | Back or forward one sentence |
| `Ctrl+Alt+C` · `Cmd+Alt+C` | Toggle click-through |
| `Ctrl+Alt+H` · `Cmd+Alt+H` | Hide or show the overlay |

## Script markers

Text in square brackets, such as `[PAUSE]` or `[SLIDE 3]`, is rendered as a badge and skipped during voice matching.

## Releasing installers

Push a version tag matching `v*` (after bumping `version` in `package.json`, `app/package.json`, `app/src-tauri/Cargo.toml`, and `app/src-tauri/tauri.conf.json`) to trigger `.github/workflows/release.yml`, which builds draft GitHub Release installers for macOS (Apple Silicon & Intel), Windows, and Linux.

## Docs & Contributing

- [Architecture](docs/architecture.md)
- [Privacy & Presenting Guide](docs/privacy-and-presenting.md)
- [Benchmarking](docs/benchmarking.md)
- [Contributing](CONTRIBUTING.md)

## License

MIT. See [LICENSE](LICENSE).
