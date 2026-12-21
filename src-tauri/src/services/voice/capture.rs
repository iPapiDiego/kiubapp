//! Native capture source. Audio callbacks never write to disk or log samples.
use cpal::traits::{DeviceTrait, HostTrait, StreamTrait};
use cpal::{FromSample, Sample, SampleFormat, SizedSample, Stream, StreamConfig};
use std::sync::{
    atomic::{AtomicBool, AtomicU8, Ordering},
    mpsc::{self, Receiver, SyncSender},
    Arc,
};
use std::time::Duration;

fn classify_error(error: &str) -> &'static str {
    let text = error.to_ascii_lowercase();
    if text.contains("permission denied")
        || text.contains("access denied")
        || text.contains("not authorized")
    {
        "mic_denied"
    } else if text.contains("no longer available") || text.contains("no such device") {
        "mic_missing"
    } else {
        "failed"
    }
}

pub struct Capture {
    pub stream: Option<Stream>,
    pub frames: Receiver<Vec<f32>>,
    pub rate: u32,
    pub channels: usize,
    pub failed: Arc<AtomicU8>,
}

fn build<T>(
    device: &cpal::Device,
    config: &StreamConfig,
    tx: SyncSender<Vec<f32>>,
    cancelled: Arc<AtomicBool>,
    paused: Arc<AtomicBool>,
    failed: Arc<AtomicU8>,
) -> Result<Stream, &'static str>
where
    T: SizedSample + Sample,
    f32: FromSample<T>,
{
    let error_flag = failed.clone();
    device
        .build_input_stream(
            config,
            move |data: &[T], _| {
                if cancelled.load(Ordering::Acquire) || paused.load(Ordering::Acquire) {
                    return;
                }
                let values = data.iter().copied().map(f32::from_sample).collect();
                if tx.try_send(values).is_err() {
                    let _ = failed.compare_exchange(0, 1, Ordering::AcqRel, Ordering::Acquire);
                }
            },
            move |error| {
                let code = match classify_error(&error.to_string()) {
                    "mic_denied" => 2,
                    "mic_missing" => 3,
                    _ => 1,
                };
                error_flag.store(code, Ordering::Release);
            },
            Some(Duration::from_secs(2)),
        )
        .map_err(|error| classify_error(&error.to_string()))
}

pub fn open(cancelled: Arc<AtomicBool>, paused: Arc<AtomicBool>) -> Result<Capture, &'static str> {
    let host = cpal::default_host();
    let device = host.default_input_device().ok_or("mic_missing")?;
    let supported = device.default_input_config().map_err(|error| match error {
        cpal::DefaultStreamConfigError::DeviceNotAvailable
        | cpal::DefaultStreamConfigError::StreamTypeNotSupported => "mic_missing",
        _ => classify_error(&error.to_string()),
    })?;
    let format = supported.sample_format();
    let config: StreamConfig = supported.into();
    let (tx, frames) = mpsc::sync_channel(64);
    let failed = Arc::new(AtomicU8::new(0));
    macro_rules! stream {
        ($t:ty) => {
            build::<$t>(&device, &config, tx, cancelled, paused, failed.clone())?
        };
    }
    let stream = match format {
        SampleFormat::F32 => stream!(f32),
        SampleFormat::F64 => stream!(f64),
        SampleFormat::I16 => stream!(i16),
        SampleFormat::I24 => stream!(cpal::I24),
        SampleFormat::I32 => stream!(i32),
        SampleFormat::I64 => stream!(i64),
        SampleFormat::U16 => stream!(u16),
        SampleFormat::U24 => stream!(cpal::U24),
        SampleFormat::U32 => stream!(u32),
        SampleFormat::U64 => stream!(u64),
        SampleFormat::I8 => stream!(i8),
        SampleFormat::U8 => stream!(u8),
        _ => return Err("failed"),
    };
    Ok(Capture {
        stream: Some(stream),
        frames,
        rate: config.sample_rate,
        channels: config.channels as usize,
        failed,
    })
}

/// Capture interface, also implemented by deterministic synthetic sources in tests.
pub trait Source {
    fn play(&self) -> Result<(), &'static str>;
    fn pause(&self) -> Result<(), &'static str>;
    fn stop(&mut self);
    fn receive(&self, timeout: Duration) -> Result<Vec<f32>, mpsc::RecvTimeoutError>;
    fn try_receive(&self) -> Result<Vec<f32>, mpsc::TryRecvError>;
    fn rate(&self) -> u32;
    fn channels(&self) -> usize;
    fn failure(&self) -> Option<&'static str>;
    fn sample_limit(&self) -> u64 {
        super::encoder::MAX_SAMPLES
    }
}
impl Source for Capture {
    fn play(&self) -> Result<(), &'static str> {
        self.stream
            .as_ref()
            .ok_or("failed")?
            .play()
            .map_err(|error| classify_error(&error.to_string()))
    }
    fn pause(&self) -> Result<(), &'static str> {
        self.stream
            .as_ref()
            .ok_or("failed")?
            .pause()
            .map_err(|_| "failed")
    }
    fn stop(&mut self) {
        self.stream.take();
    }
    fn receive(&self, timeout: Duration) -> Result<Vec<f32>, mpsc::RecvTimeoutError> {
        self.frames.recv_timeout(timeout)
    }
    fn try_receive(&self) -> Result<Vec<f32>, mpsc::TryRecvError> {
        self.frames.try_recv()
    }
    fn rate(&self) -> u32 {
        self.rate
    }
    fn channels(&self) -> usize {
        self.channels
    }
    fn failure(&self) -> Option<&'static str> {
        match self.failed.load(Ordering::Acquire) {
            0 => None,
            2 => Some("mic_denied"),
            3 => Some("mic_missing"),
            _ => Some("failed"),
        }
    }
}
