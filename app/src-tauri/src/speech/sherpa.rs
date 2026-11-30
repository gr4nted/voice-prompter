//! Streaming on-device speech recognition powered by `sherpa-onnx`.

use sherpa_onnx::{OnlineRecognizer, OnlineRecognizerConfig, OnlineStream};

use super::model::ZipformerModelPaths;
use super::{split_words, SpeechEngine, TranscriptEvent};

pub struct SherpaEngine {
    recognizer: OnlineRecognizer,
    stream: OnlineStream,
    last_text: String,
}

// `OnlineRecognizer` and `OnlineStream` wrap opaque C pointers owned exclusively by this struct
// and are only accessed from one worker thread at a time.
unsafe impl Send for SherpaEngine {}

impl SherpaEngine {
    pub fn load(paths: &ZipformerModelPaths) -> Result<Self, String> {
        let mut config = OnlineRecognizerConfig::default();

        config.model_config.transducer.encoder = Some(path_str(&paths.encoder)?);
        config.model_config.transducer.decoder = Some(path_str(&paths.decoder)?);
        config.model_config.transducer.joiner = Some(path_str(&paths.joiner)?);
        config.model_config.tokens = Some(path_str(&paths.tokens)?);
        config.model_config.num_threads = 2;
        config.model_config.provider = Some("cpu".into());
        config.model_config.debug = false;

        config.decoding_method = Some("greedy_search".into());
        config.enable_endpoint = true;
        config.rule1_min_trailing_silence = 2.4;
        config.rule2_min_trailing_silence = 1.0;
        config.rule3_min_utterance_length = 15.0;

        let recognizer = OnlineRecognizer::create(&config)
            .ok_or_else(|| "Failed to initialize sherpa-onnx recognizer with the downloaded model.".to_string())?;
        let stream = recognizer.create_stream();

        Ok(Self {
            recognizer,
            stream,
            last_text: String::new(),
        })
    }
}

impl SpeechEngine for SherpaEngine {
    fn accept_samples(&mut self, sample_rate: u32, samples: &[f32]) -> Vec<TranscriptEvent> {
        let mut events = Vec::new();
        if samples.is_empty() {
            return events;
        }

        self.stream.accept_waveform(sample_rate as i32, samples);
        while self.recognizer.is_ready(&self.stream) {
            self.recognizer.decode(&self.stream);
        }

        let text = self
            .recognizer
            .get_result(&self.stream)
            .map(|r| r.text)
            .unwrap_or_default();
        let trimmed = text.trim();

        if self.recognizer.is_endpoint(&self.stream) {
            if !trimmed.is_empty() {
                let words = split_words(trimmed);
                if !words.is_empty() {
                    events.push(TranscriptEvent {
                        words,
                        is_final: true,
                    });
                }
            }
            self.last_text.clear();
            self.recognizer.reset(&self.stream);
        } else if !trimmed.is_empty() && trimmed != self.last_text {
            self.last_text = trimmed.to_string();
            let words = split_words(trimmed);
            if !words.is_empty() {
                events.push(TranscriptEvent {
                    words,
                    is_final: false,
                });
            }
        }

        events
    }

    fn reset(&mut self) {
        self.last_text.clear();
        self.recognizer.reset(&self.stream);
    }
}

fn path_str(path: &std::path::Path) -> Result<String, String> {
    path.to_str()
        .map(str::to_string)
        .ok_or_else(|| format!("Invalid UTF-8 path: {}", path.display()))
}
