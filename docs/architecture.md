# Architecture

Voice Prompter is split into a standalone TypeScript alignment engine (`engine/`) and a cross-platform Tauri v2 desktop app (`app/`). Six modules keep scrolling logic independent of how it is driven:

```
microphone (cpal) -> speech recogniser (sherpa-onnx) -> script aligner -> prompter core -> overlay window
                                                             ^                  ^
                                                        script store         hotkeys
```

## Modules

| Module | Location | Responsibility |
| --- | --- | --- |
| **Microphone & recogniser** | `app/src-tauri/src/audio.rs`, `app/src-tauri/src/speech/`, `engine/src/recognizer.ts`, `app/src/recognisers/` | Captures default or selected mic input via `cpal`, resamples to 16 kHz mono, and streams audio through a `SpeechEngine` trait implementation (`sherpa-onnx` by default). |
| **Script parser & aligner** | `engine/src/script.ts`, `engine/src/numbers.ts`, `engine/src/normalize.ts`, `engine/src/aligner.ts`, `engine/src/transcript.ts` | Zero-dependency TypeScript package. Normalises text and spoken numbers on both sides, buffers interim/final hypotheses, and runs forward-biased Smith-Waterman local alignment with fuzzy word matching. |
| **Script & settings store** | `app/src-tauri/src/store.rs`, `app/src/store.ts`, `app/src/settings.ts` | Saves scripts as plain `.txt`/`.md` files in `<app_data_dir>/scripts/` and settings in `<app_data_dir>/settings.json` with atomic writes (falling back to `localStorage` in plain browser dev mode). |
| **Prompter core** | `app/src/session.ts` | Owns the active script, aligner, voice-following vs fixed-WPM mode, sentence jumps, and manual resync (including flushing the active ASR stream). |
| **Overlay window** | `app/src/prompter.ts`, `app/src/main.ts`, `app/src-tauri/tauri.conf.json`, `app/src-tauri/src/lib.rs` | Frameless, transparent, always-on-top window (with `FullScreenAuxiliary` on macOS so it floats over fullscreen presentation apps), click-through toggle, screen-capture protection toggle, mirror mode, opacity, and font size. |
| **Global hotkeys** | `app/src/hotkeys.ts` | Registers customizable OS-wide shortcuts via `tauri-plugin-global-shortcut` with conflict detection and a click-through lockout guard. |

## Tauri IPC contract

The Rust shell exposes these commands and events to the web UI:

### Speech
- `start_listening(deviceName?: string | null)`: ensures the local model is cached, opens the microphone, and starts streaming inference.
- `stop_listening()`: stops the microphone while keeping the loaded model warm in memory for instant resume.
- `reset_listening()`: flushes the active utterance buffer after a manual click/hotkey jump so stale interim words cannot drag the position backward.
- `list_microphones()`: returns available input device names with the system default first.
- Events emitted by Rust:
  - `transcript`: `{ "words": string[], "final": boolean }`
  - `speech-status`: `string` (one-time model download progress and load status)
  - `speech-error`: `string` (microphone stream errors)

### Local-first storage
- `list_scripts()`, `save_script(title, content, existingId?)`, `delete_script(id)`, `get_scripts_dir()`
- `load_settings()`, `save_settings(json)`

## Swapping or adding a speech backend

To add another on-device recogniser (for example `whisper-rs`, Vosk, or a multilingual `sherpa-onnx` model):

1. Implement the `SpeechEngine` trait in `app/src-tauri/src/speech/` (`accept_samples(&mut self, sample_rate: u32, samples: &[f32]) -> Vec<TranscriptEvent>` and `reset(&mut self)`).
2. Add model resolution/loading in `app/src-tauri/src/speech/model.rs`.
3. Select the engine in `app/src-tauri/src/lib.rs` without changing `audio.rs`, `engine/`, or the overlay UI.
