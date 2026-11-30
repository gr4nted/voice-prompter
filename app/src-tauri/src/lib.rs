//! Native shell for Voice Prompter.
//!
//! The window itself (frameless, transparent, always on top) is configured in `tauri.conf.json`.
//! Click-through, hiding from screen capture, dragging and resizing are driven from the web UI
//! through Tauri's window API, and global hotkeys through the global-shortcut plugin.
//!
//! Speech recognition runs 100% on-device:
//! * `start_listening` ensures the local `sherpa-onnx` model is cached, loads it once, opens the
//!   microphone via `cpal`, and emits `transcript` events (`{ words, final }`), `speech-status`
//!   updates, and `speech-error` messages.
//! * `stop_listening` closes the microphone and keeps the loaded model warm for instant resume.

mod audio;
mod speech;
mod store;

use std::sync::{
    atomic::{AtomicBool, Ordering},
    mpsc, Arc, Mutex,
};
use std::thread::{self, JoinHandle};

use tauri::{AppHandle, Emitter, Manager, State};

use crate::audio::{MicCapture, TARGET_SAMPLE_RATE};
use crate::speech::model::ensure_zipformer_model;
use crate::speech::sherpa::SherpaEngine;
use crate::speech::SpeechEngine;

struct ActiveSession {
    stop: Arc<AtomicBool>,
    reset_requested: Arc<AtomicBool>,
    mic: Option<MicCapture>,
    worker: Option<JoinHandle<Box<dyn SpeechEngine>>>,
}

#[derive(Default)]
struct SpeechState {
    active: Mutex<Option<ActiveSession>>,
    cached_engine: Mutex<Option<Box<dyn SpeechEngine>>>,
    pending_cancel: Mutex<Option<Arc<AtomicBool>>>,
}

impl SpeechState {
    fn stop_all(&self) {
        if let Ok(mut pending) = self.pending_cancel.lock() {
            if let Some(flag) = pending.take() {
                flag.store(true, Ordering::Relaxed);
            }
        }

        let session = self.active.lock().ok().and_then(|mut guard| guard.take());
        if let Some(mut session) = session {
            session.stop.store(true, Ordering::Relaxed);
            // Dropping MicCapture stops the audio stream and closes the sample channel,
            // which unblocks the inference worker immediately.
            drop(session.mic.take());
            if let Some(worker) = session.worker.take() {
                if let Ok(mut engine) = worker.join() {
                    engine.reset();
                    if let Ok(mut cache) = self.cached_engine.lock() {
                        *cache = Some(engine);
                    }
                }
            }
        }
    }
}

#[tauri::command]
async fn start_listening(
    app: AppHandle,
    state: State<'_, SpeechState>,
    device_name: Option<String>,
) -> Result<(), String> {
    // Stop any previous session or download cleanly before starting a new one.
    state.stop_all();

    let cancel = Arc::new(AtomicBool::new(false));
    {
        let mut pending = state
            .pending_cancel
            .lock()
            .map_err(|_| "Speech state lock poisoned.".to_string())?;
        *pending = Some(Arc::clone(&cancel));
    }

    // Reuse the warm model if already loaded; otherwise download (once) and load it.
    let cached = state
        .cached_engine
        .lock()
        .map_err(|_| "Speech state lock poisoned.".to_string())?
        .take();

    let mut engine: Box<dyn SpeechEngine> = match cached {
        Some(engine) => engine,
        None => {
            let data_dir = app
                .path()
                .app_data_dir()
                .map_err(|err| format!("Could not resolve app data directory: {err}"))?;

            let status_app = app.clone();
            let paths = ensure_zipformer_model(&data_dir, Arc::clone(&cancel), move |msg| {
                let _ = status_app.emit("speech-status", msg);
            })
            .await?;

            if cancel.load(Ordering::Relaxed) {
                return Err("Listening cancelled.".into());
            }

            let _ = app.emit("speech-status", "Loading on-device speech model…");
            let loaded = tokio::task::spawn_blocking(move || {
                SherpaEngine::load(&paths).map(|e| Box::new(e) as Box<dyn SpeechEngine>)
            })
            .await
            .map_err(|err| format!("Model loader task failed: {err}"))??;

            if cancel.load(Ordering::Relaxed) {
                if let Ok(mut cache) = state.cached_engine.lock() {
                    *cache = Some(loaded);
                }
                return Err("Listening cancelled.".into());
            }

            loaded
        }
    };

    engine.reset();

    // Clear the pending download/load cancellation handle now that we are entering active capture.
    if let Ok(mut pending) = state.pending_cancel.lock() {
        *pending = None;
    }

    // Bounded channel (~64 chunks ≈ 1–2s buffer) so the audio callback never blocks on inference.
    let (tx, rx) = mpsc::sync_channel::<Vec<f32>>(64);
    let err_app = app.clone();
    let mic = match MicCapture::start(
        tx,
        device_name,
        Arc::new(move |msg| {
            let _ = err_app.emit("speech-error", msg);
        }),
    ) {
        Ok(mic) => mic,
        Err(err) => {
            if let Ok(mut cache) = state.cached_engine.lock() {
                *cache = Some(engine);
            }
            return Err(err);
        }
    };

    let stop = Arc::new(AtomicBool::new(false));
    let stop_worker = Arc::clone(&stop);
    let reset_requested = Arc::new(AtomicBool::new(false));
    let reset_worker = Arc::clone(&reset_requested);
    let worker_app = app.clone();

    let worker = thread::Builder::new()
        .name("voice-prompter-asr".into())
        .spawn(move || {
            while !stop_worker.load(Ordering::Relaxed) {
                match rx.recv() {
                    Ok(chunk) => {
                        if reset_worker.swap(false, Ordering::AcqRel) {
                            engine.reset();
                            while rx.try_recv().is_ok() {}
                            continue;
                        }
                        for event in engine.accept_samples(TARGET_SAMPLE_RATE, &chunk) {
                            let _ = worker_app.emit("transcript", &event);
                        }
                    }
                    Err(_) => break,
                }
            }
            engine
        })
        .map_err(|err| format!("Could not spawn speech worker thread: {err}"))?;

    let mut active = state
        .active
        .lock()
        .map_err(|_| "Speech state lock poisoned.".to_string())?;
    *active = Some(ActiveSession {
        stop,
        reset_requested,
        mic: Some(mic),
        worker: Some(worker),
    });

    Ok(())
}

#[tauri::command]
fn stop_listening(state: State<'_, SpeechState>) -> Result<(), String> {
    state.stop_all();
    Ok(())
}

#[tauri::command]
fn list_microphones() -> Result<Vec<String>, String> {
    audio::list_input_devices()
}

#[tauri::command]
fn reset_listening(state: State<'_, SpeechState>) -> Result<(), String> {
    if let Ok(active) = state.active.lock() {
        if let Some(session) = active.as_ref() {
            session.reset_requested.store(true, Ordering::Release);
        }
    }
    Ok(())
}

fn data_dir(app: &AppHandle) -> Result<std::path::PathBuf, String> {
    app.path()
        .app_data_dir()
        .map_err(|err| format!("Could not resolve app data directory: {err}"))
}

#[tauri::command]
fn list_scripts(app: AppHandle) -> Result<Vec<store::ScriptEntry>, String> {
    store::list_scripts(&data_dir(&app)?)
}

#[tauri::command]
fn save_script(
    app: AppHandle,
    title: String,
    content: String,
    existing_id: Option<String>,
) -> Result<store::ScriptEntry, String> {
    store::save_script(&data_dir(&app)?, &title, &content, existing_id.as_deref())
}

#[tauri::command]
fn delete_script(app: AppHandle, id: String) -> Result<(), String> {
    store::delete_script(&data_dir(&app)?, &id)
}

#[tauri::command]
fn get_scripts_dir(app: AppHandle) -> Result<String, String> {
    let dir = store::scripts_dir(&data_dir(&app)?);
    std::fs::create_dir_all(&dir)
        .map_err(|err| format!("Could not create scripts directory: {err}"))?;
    Ok(dir.to_string_lossy().into_owned())
}

#[tauri::command]
fn load_settings(app: AppHandle) -> Result<Option<String>, String> {
    store::load_settings_json(&data_dir(&app)?)
}

#[tauri::command]
fn save_settings(app: AppHandle, json: String) -> Result<(), String> {
    store::save_settings_json(&data_dir(&app)?, &json)
}

fn configure_overlay_window(app: &tauri::App) {
    let Some(window) = app.get_webview_window("main") else {
        return;
    };
    let _ = window.set_visible_on_all_workspaces(true);

    // On macOS, `FullScreenAuxiliary` lets the overlay float over native fullscreen apps
    // (Keynote, PowerPoint, Chrome fullscreen) rather than being hidden behind their Space.
    #[cfg(target_os = "macos")]
    if let Ok(raw) = window.ns_window() {
        use objc2_app_kit::{NSFloatingWindowLevel, NSWindow, NSWindowCollectionBehavior};
        // SAFETY: Tauri's `ns_window()` returns a valid `NSWindow *` on the main thread during setup.
        unsafe {
            let ns_window = &*(raw as *const NSWindow);
            ns_window.setCollectionBehavior(
                NSWindowCollectionBehavior::CanJoinAllSpaces
                    | NSWindowCollectionBehavior::Stationary
                    | NSWindowCollectionBehavior::FullScreenAuxiliary,
            );
            ns_window.setLevel(NSFloatingWindowLevel);
        }
    }
}

pub fn run() {
    tauri::Builder::default()
        .manage(SpeechState::default())
        .plugin(tauri_plugin_global_shortcut::Builder::new().build())
        .setup(|app| {
            configure_overlay_window(app);
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            start_listening,
            stop_listening,
            reset_listening,
            list_microphones,
            list_scripts,
            save_script,
            delete_script,
            get_scripts_dir,
            load_settings,
            save_settings
        ])
        .run(tauri::generate_context!())
        .expect("error while running Voice Prompter");
}
