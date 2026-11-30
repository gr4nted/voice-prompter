//! Downloads and caches the default on-device `sherpa-onnx` streaming Zipformer model
//! inside the application's local data directory. Once cached, the app works 100% offline.

use std::path::{Path, PathBuf};
use std::sync::{
    atomic::{AtomicBool, Ordering},
    Arc,
};
use std::time::{Duration, Instant};

use tokio::io::AsyncWriteExt;

const MODEL_DIR_NAME: &str = "sherpa-onnx-streaming-zipformer-en-2023-06-26";
const BASE_URL: &str =
    "https://huggingface.co/csukuangfj/sherpa-onnx-streaming-zipformer-en-2023-06-26/resolve/main";

const ENCODER_FILE: &str = "encoder-epoch-99-avg-1-chunk-16-left-128.int8.onnx";
const DECODER_FILE: &str = "decoder-epoch-99-avg-1-chunk-16-left-128.onnx";
const JOINER_FILE: &str = "joiner-epoch-99-avg-1-chunk-16-left-128.int8.onnx";
const TOKENS_FILE: &str = "tokens.txt";

const MODEL_FILES: &[&str] = &[ENCODER_FILE, DECODER_FILE, JOINER_FILE, TOKENS_FILE];

#[derive(Debug, Clone)]
pub struct ZipformerModelPaths {
    pub encoder: PathBuf,
    pub decoder: PathBuf,
    pub joiner: PathBuf,
    pub tokens: PathBuf,
}

impl ZipformerModelPaths {
    pub fn in_dir(dir: &Path) -> Self {
        Self {
            encoder: dir.join(ENCODER_FILE),
            decoder: dir.join(DECODER_FILE),
            joiner: dir.join(JOINER_FILE),
            tokens: dir.join(TOKENS_FILE),
        }
    }

    pub fn is_complete(&self) -> bool {
        [&self.encoder, &self.decoder, &self.joiner, &self.tokens]
            .iter()
            .all(|p| p.metadata().map(|m| m.len() > 0).unwrap_or(false))
    }
}

/// Ensure the streaming Zipformer model files exist on disk, downloading any missing files once.
pub async fn ensure_zipformer_model<F>(
    app_data_dir: &Path,
    cancel: Arc<AtomicBool>,
    on_status: F,
) -> Result<ZipformerModelPaths, String>
where
    F: Fn(&str) + Send + Sync,
{
    let model_dir = app_data_dir.join("models").join(MODEL_DIR_NAME);
    let paths = ZipformerModelPaths::in_dir(&model_dir);

    if paths.is_complete() {
        return Ok(paths);
    }

    tokio::fs::create_dir_all(&model_dir)
        .await
        .map_err(|err| format!("Could not create model directory: {err}"))?;

    let client = reqwest::Client::builder()
        .user_agent("voice-prompter/0.1.0")
        .build()
        .map_err(|err| format!("Could not create HTTP client: {err}"))?;

    let total_files = MODEL_FILES.len();
    for (index, filename) in MODEL_FILES.iter().enumerate() {
        let dest = model_dir.join(filename);
        if dest.metadata().map(|m| m.len() > 0).unwrap_or(false) {
            continue;
        }

        if cancel.load(Ordering::Relaxed) {
            return Err("Model download cancelled.".into());
        }

        let url = format!("{BASE_URL}/{filename}");
        on_status(&format!(
            "Downloading speech model ({}/{total_files})…",
            index + 1
        ));

        download_file(
            &client,
            &url,
            &dest,
            index + 1,
            total_files,
            &cancel,
            &on_status,
        )
        .await?;
    }

    Ok(paths)
}

async fn download_file<F>(
    client: &reqwest::Client,
    url: &str,
    dest: &Path,
    file_num: usize,
    total_files: usize,
    cancel: &Arc<AtomicBool>,
    on_status: &F,
) -> Result<(), String>
where
    F: Fn(&str) + Send + Sync,
{
    let mut response = client
        .get(url)
        .send()
        .await
        .map_err(|err| format!("Failed to download speech model: {err}"))?;

    if !response.status().is_success() {
        return Err(format!(
            "Speech model download failed with HTTP {}",
            response.status()
        ));
    }

    let total_bytes = response.content_length();
    let tmp_path = dest.with_extension("part");
    let mut file = tokio::fs::File::create(&tmp_path)
        .await
        .map_err(|err| format!("Could not write model file: {err}"))?;

    let mut downloaded: u64 = 0;
    let mut last_report = Instant::now();

    loop {
        if cancel.load(Ordering::Relaxed) {
            drop(file);
            let _ = tokio::fs::remove_file(&tmp_path).await;
            return Err("Model download cancelled.".into());
        }

        let chunk = match response.chunk().await {
            Ok(Some(bytes)) => bytes,
            Ok(None) => break,
            Err(err) => {
                drop(file);
                let _ = tokio::fs::remove_file(&tmp_path).await;
                return Err(format!("Error while downloading speech model: {err}"));
            }
        };

        file.write_all(&chunk)
            .await
            .map_err(|err| format!("Could not save model data: {err}"))?;
        downloaded += chunk.len() as u64;

        if last_report.elapsed() >= Duration::from_millis(200) {
            last_report = Instant::now();
            if let Some(total) = total_bytes.filter(|&n| n > 0) {
                let pct = ((downloaded as f64 / total as f64) * 100.0).min(100.0) as u32;
                let mb_done = downloaded as f64 / (1024.0 * 1024.0);
                let mb_total = total as f64 / (1024.0 * 1024.0);
                on_status(&format!(
                    "Downloading speech model ({file_num}/{total_files}): {pct}% ({mb_done:.1}/{mb_total:.1} MB)"
                ));
            } else {
                let mb_done = downloaded as f64 / (1024.0 * 1024.0);
                on_status(&format!(
                    "Downloading speech model ({file_num}/{total_files}): {mb_done:.1} MB"
                ));
            }
        }
    }

    file.flush()
        .await
        .map_err(|err| format!("Could not flush model file: {err}"))?;
    drop(file);

    tokio::fs::rename(&tmp_path, dest)
        .await
        .map_err(|err| format!("Could not finalize model file: {err}"))?;

    Ok(())
}
