//! Cross-platform microphone capture using `cpal`, downmixed to mono and resampled to 16 kHz `f32`.

use std::sync::{
    atomic::{AtomicBool, Ordering},
    mpsc::{self, SyncSender},
    Arc,
};
use std::thread::{self, JoinHandle};
use std::time::Duration;

use cpal::traits::{DeviceTrait, HostTrait, StreamTrait};
use cpal::{Sample, SampleFormat};

pub const TARGET_SAMPLE_RATE: u32 = 16_000;

/// Stateful linear resampler from an arbitrary device sample rate to `TARGET_SAMPLE_RATE`.
pub struct Resampler {
    ratio: f64,
    pos: f64,
    prev: f32,
    has_prev: bool,
}

impl Resampler {
    pub fn new(input_rate: u32, output_rate: u32) -> Self {
        Self {
            ratio: input_rate as f64 / output_rate as f64,
            pos: 0.0,
            prev: 0.0,
            has_prev: false,
        }
    }

    pub fn process(&mut self, input: &[f32]) -> Vec<f32> {
        if input.is_empty() {
            return Vec::new();
        }
        if (self.ratio - 1.0).abs() < 1e-6 {
            self.prev = *input.last().unwrap_or(&0.0);
            self.has_prev = true;
            return input.to_vec();
        }

        let estimated = ((input.len() as f64) / self.ratio).ceil() as usize + 2;
        let mut out = Vec::with_capacity(estimated);

        let len = input.len() as f64;
        while self.pos < len {
            let idx = self.pos.floor() as isize;
            let frac = (self.pos - idx as f64) as f32;

            let s0 = if idx < 0 {
                if self.has_prev {
                    self.prev
                } else {
                    input[0]
                }
            } else {
                input[idx as usize]
            };

            let next_idx = idx + 1;
            let s1 = if next_idx < 0 {
                input[0]
            } else if (next_idx as usize) < input.len() {
                input[next_idx as usize]
            } else {
                // Wait for the next chunk so we can interpolate cleanly across boundaries.
                break;
            };

            out.push(s0 + (s1 - s0) * frac);
            self.pos += self.ratio;
        }

        self.pos -= len;
        self.prev = input[input.len() - 1];
        self.has_prev = true;
        out
    }
}

/// Downmix interleaved multi-channel samples into mono `f32`.
pub fn downmix_mono<T: Sample>(data: &[T], channels: usize, to_f32: impl Fn(T) -> f32) -> Vec<f32> {
    if channels <= 1 {
        return data.iter().copied().map(to_f32).collect();
    }
    let frames = data.len() / channels;
    let mut mono = Vec::with_capacity(frames);
    let inv = 1.0 / channels as f32;
    for frame in data.chunks_exact(channels) {
        let sum: f32 = frame.iter().copied().map(&to_f32).sum();
        mono.push(sum * inv);
    }
    mono
}

/// Enumerate available microphone input device names, putting the system default first.
pub fn list_input_devices() -> Result<Vec<String>, String> {
    let host = cpal::default_host();
    let default_name = host
        .default_input_device()
        .and_then(|d| d.name().ok());

    let devices = host
        .input_devices()
        .map_err(|err| format!("Could not enumerate audio input devices: {err}"))?;

    let mut names = Vec::new();
    if let Some(ref def) = default_name {
        if !def.is_empty() {
            names.push(def.clone());
        }
    }
    for device in devices {
        if let Ok(name) = device.name() {
            if !name.is_empty() && !names.contains(&name) {
                names.push(name);
            }
        }
    }
    Ok(names)
}

/// Handle to a running microphone capture thread. Dropping closes the mic.
pub struct MicCapture {
    stop: Arc<AtomicBool>,
    handle: Option<JoinHandle<()>>,
}

impl MicCapture {
    /// Start capturing from `device_name` (or the system default when `None`/empty),
    /// pushing 16 kHz mono chunks into `tx`. Also forwards fatal capture errors to `on_error`.
    pub fn start(
        tx: SyncSender<Vec<f32>>,
        device_name: Option<String>,
        on_error: Arc<dyn Fn(String) + Send + Sync>,
    ) -> Result<Self, String> {
        let stop = Arc::new(AtomicBool::new(false));
        let stop_thread = Arc::clone(&stop);

        // Wait for the capture thread to open the device so startup errors return synchronously.
        let (init_tx, init_rx) = mpsc::channel::<Result<(), String>>();

        let handle = thread::Builder::new()
            .name("voice-prompter-mic".into())
            .spawn(move || {
                let setup = open_input_stream(tx, device_name.as_deref(), on_error);
                match setup {
                    Ok(stream) => {
                        if let Err(err) = stream.play() {
                            let _ = init_tx.send(Err(format!("Could not start microphone stream: {err}")));
                            return;
                        }
                        let _ = init_tx.send(Ok(()));
                        while !stop_thread.load(Ordering::Relaxed) {
                            thread::sleep(Duration::from_millis(30));
                        }
                        drop(stream);
                    }
                    Err(err) => {
                        let _ = init_tx.send(Err(err));
                    }
                }
            })
            .map_err(|err| format!("Could not spawn microphone thread: {err}"))?;

        match init_rx.recv() {
            Ok(Ok(())) => Ok(Self {
                stop,
                handle: Some(handle),
            }),
            Ok(Err(err)) => {
                let _ = handle.join();
                Err(err)
            }
            Err(_) => {
                let _ = handle.join();
                Err("Microphone thread exited unexpectedly.".into())
            }
        }
    }

    fn stop_inner(&mut self) {
        self.stop.store(true, Ordering::Relaxed);
        if let Some(handle) = self.handle.take() {
            let _ = handle.join();
        }
    }
}

impl Drop for MicCapture {
    fn drop(&mut self) {
        self.stop_inner();
    }
}

fn open_input_stream(
    tx: SyncSender<Vec<f32>>,
    device_name: Option<&str>,
    on_error: Arc<dyn Fn(String) + Send + Sync>,
) -> Result<cpal::Stream, String> {
    let host = cpal::default_host();
    let device = match device_name.filter(|n| !n.trim().is_empty()) {
        Some(wanted) => host
            .input_devices()
            .map_err(|err| format!("Could not enumerate microphones: {err}"))?
            .find(|d| d.name().ok().as_deref() == Some(wanted))
            .ok_or_else(|| {
                format!("Microphone \"{wanted}\" is not connected. Choose another microphone in Settings.")
            })?,
        None => host
            .default_input_device()
            .ok_or_else(|| "No microphone found. Check your system audio input settings.".to_string())?,
    };

    let config = device
        .default_input_config()
        .map_err(|err| format!("Could not read microphone configuration: {err}"))?;

    let channels = config.channels() as usize;
    let input_rate = config.sample_rate().0;
    let sample_format = config.sample_format();
    let stream_config: cpal::StreamConfig = config.into();

    let err_cb = move |err: cpal::StreamError| {
        on_error(format!("Microphone error: {err}"));
    };

    match sample_format {
        SampleFormat::F32 => {
            let mut resampler = Resampler::new(input_rate, TARGET_SAMPLE_RATE);
            device.build_input_stream(
                &stream_config,
                move |data: &[f32], _| {
                    let mono = downmix_mono(data, channels, |s| s);
                    let resampled = resampler.process(&mono);
                    if !resampled.is_empty() {
                        let _ = tx.try_send(resampled);
                    }
                },
                err_cb,
                None,
            )
        }
        SampleFormat::I16 => {
            let mut resampler = Resampler::new(input_rate, TARGET_SAMPLE_RATE);
            device.build_input_stream(
                &stream_config,
                move |data: &[i16], _| {
                    let mono = downmix_mono(data, channels, |s| s as f32 / i16::MAX as f32);
                    let resampled = resampler.process(&mono);
                    if !resampled.is_empty() {
                        let _ = tx.try_send(resampled);
                    }
                },
                err_cb,
                None,
            )
        }
        SampleFormat::U16 => {
            let mut resampler = Resampler::new(input_rate, TARGET_SAMPLE_RATE);
            device.build_input_stream(
                &stream_config,
                move |data: &[u16], _| {
                    let mono = downmix_mono(data, channels, |s| (s as f32 / u16::MAX as f32) * 2.0 - 1.0);
                    let resampled = resampler.process(&mono);
                    if !resampled.is_empty() {
                        let _ = tx.try_send(resampled);
                    }
                },
                err_cb,
                None,
            )
        }
        other => {
            return Err(format!("Unsupported microphone sample format: {other:?}"));
        }
    }
    .map_err(|err| format!("Could not open microphone stream: {err}"))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn downmixes_stereo_to_mono() {
        let stereo = vec![0.2_f32, 0.6, -0.4, 0.4];
        let mono = downmix_mono(&stereo, 2, |s| s);
        assert_eq!(mono.len(), 2);
        assert!((mono[0] - 0.4).abs() < 1e-6);
        assert!((mono[1] - 0.0).abs() < 1e-6);
    }

    #[test]
    fn resamples_48khz_to_16khz_across_chunks() {
        let mut r = Resampler::new(48_000, 16_000);
        let mut out = Vec::new();
        // 1 second of 48 kHz split into 10 chunks of 4800 samples -> ~16,000 samples.
        for _ in 0..10 {
            out.extend(r.process(&vec![0.5_f32; 4_800]));
        }
        assert!((out.len() as isize - 16_000).abs() <= 2);
        assert!(out.iter().all(|&s| (s - 0.5).abs() < 1e-5));
    }

    #[test]
    fn passthrough_at_16khz() {
        let mut r = Resampler::new(16_000, 16_000);
        let input = vec![0.1_f32, -0.2, 0.3];
        assert_eq!(r.process(&input), input);
    }
}
