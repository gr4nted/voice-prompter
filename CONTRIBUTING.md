# Contributing to Voice Prompter

Thanks for helping make Voice Prompter better for students and presenters!

## Repository layout

- `engine/` (`@voice-prompter/engine`) — Standalone, zero-dependency TypeScript package for script parsing, number normalisation, and speech-to-script alignment.
- `app/src/` — Lightweight vanilla TypeScript + Vite overlay UI and recogniser adapters.
- `app/src-tauri/` — Rust Tauri v2 desktop shell, `cpal` microphone capture, `sherpa-onnx` streaming engine, and plain-file storage.
- `docs/` — Architecture, privacy/presenting guide, and alignment benchmarking notes.

## Development setup

Prerequisites:
- Node.js 20+
- Rust (`rustup`) and the [Tauri v2 prerequisites](https://tauri.app/start/prerequisites/) for your OS (on Linux, also `libasound2-dev` for `cpal`)

```bash
npm install
npm test             # engine unit + simulation tests
npm run typecheck    # TypeScript checks for engine and app
npm run build:ui     # Vite frontend bundle
cargo test --manifest-path app/src-tauri/Cargo.toml
cargo clippy --manifest-path app/src-tauri/Cargo.toml --all-targets -- -D warnings

npm run dev          # launch the full floating desktop app
```

To iterate on the overlay UI quickly in a browser without compiling Rust:

```bash
npm run dev:ui -w voice-prompter-app
```

## Before opening a pull request

1. Keep `engine/` free of UI, DOM, and I/O dependencies so other projects can reuse it cleanly.
2. Add or update unit tests for any change to parsing, number normalisation, alignment, audio resampling, or file storage.
3. Run `npm test`, `npm run typecheck`, `cargo test`, and `cargo clippy` locally — CI checks all of these on macOS, Linux, and Windows.
4. Preserve the privacy guarantee: speech processing must remain on-device by default and audio must never be uploaded.

## Good starter contributions

- **Additional on-device models**: Add multilingual `sherpa-onnx` models or an optional `whisper-rs` (`whisper.cpp`) backend behind `SpeechEngine`.
- **Recorded-reading evaluation corpus**: Contribute open-licensed sample scripts + ASR transcript traces so alignment improvements can be benchmarked objectively.
- **Number & abbreviation edge cases**: Add test cases for dates, times, fractions, or domain-specific shorthand in `engine/test/numbers.test.ts`.
- **Platform testing**: Test screen-capture hiding, microphone sharing, and global hotkeys on Windows and Linux (X11 / Wayland) and document findings in `docs/privacy-and-presenting.md`.

## License

By contributing, you agree that your contributions will be licensed under the MIT License ([LICENSE](LICENSE)).
