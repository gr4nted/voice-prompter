//! On-device speech recognition abstraction and implementations.
//!
//! Engines implement [`SpeechEngine`] so models (sherpa-onnx, whisper.cpp, Vosk) can be swapped
//! without changing the microphone pipeline or the UI contract.

pub mod model;
pub mod sherpa;

use serde::Serialize;

/// Payload emitted as Tauri `transcript` events. Matches `RecognitionResult` in `@voice-prompter/engine`.
#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
pub struct TranscriptEvent {
    pub words: Vec<String>,
    #[serde(rename = "final")]
    pub is_final: bool,
}

/// Interface for a streaming on-device speech recogniser.
pub trait SpeechEngine: Send {
    /// Feed a chunk of mono `f32` audio samples and return zero or more transcript updates.
    fn accept_samples(&mut self, sample_rate: u32, samples: &[f32]) -> Vec<TranscriptEvent>;

    /// Reset internal decoder state for a fresh listening session.
    fn reset(&mut self);
}

/// Split recognised text into non-empty words.
pub fn split_words(text: &str) -> Vec<String> {
    text.split_whitespace().map(str::to_string).collect()
}
