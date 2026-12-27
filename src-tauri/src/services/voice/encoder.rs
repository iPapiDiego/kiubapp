//! Streaming mono resampling, Opus encoding and Ogg framing.
use ogg::writing::{PacketWriteEndInfo, PacketWriter};
use opus::{Application, Channels, Encoder};

const RATE: u64 = 48_000;
const FRAME: usize = 960;
pub const MAX_SAMPLES: u64 = RATE * 15 * 60;

pub struct EncodedVoice {
    pub bytes: Vec<u8>,
    pub samples: u64,
    pub waveform: Vec<u8>,
}

pub struct VoiceEncoder {
    encoder: Encoder,
    writer: PacketWriter<'static, Vec<u8>>,
    pre_skip: u16,
    input_rate: u64,
    input_index: u64,
    next_output: u64,
    previous: Option<f32>,
    pending: Vec<f32>,
    packet: Option<(Vec<u8>, u64)>,
    encoded_samples: u64,
    samples: u64,
    peaks: Vec<f32>,
    peak: f32,
    last_peak: f32,
    max_samples: u64,
}

impl VoiceEncoder {
    pub fn new(input_rate: u32) -> Result<Self, ()> {
        if !(8_000..=384_000).contains(&input_rate) {
            return Err(());
        }
        let mut encoder =
            Encoder::new(48_000, Channels::Mono, Application::Voip).map_err(|_| ())?;
        let pre_skip = u16::try_from(encoder.get_lookahead().map_err(|_| ())?).map_err(|_| ())?;
        let mut writer = PacketWriter::new(Vec::new());
        let mut head = b"OpusHead\x01\x01".to_vec();
        head.extend_from_slice(&pre_skip.to_le_bytes());
        head.extend_from_slice(&48_000u32.to_le_bytes());
        head.extend_from_slice(&0i16.to_le_bytes());
        head.push(0);
        writer
            .write_packet(head, 1, PacketWriteEndInfo::EndPage, 0)
            .map_err(|_| ())?;
        let vendor = b"whatsapp-app";
        let mut tags = b"OpusTags".to_vec();
        tags.extend_from_slice(&(vendor.len() as u32).to_le_bytes());
        tags.extend_from_slice(vendor);
        tags.extend_from_slice(&0u32.to_le_bytes());
        writer
            .write_packet(tags, 1, PacketWriteEndInfo::EndPage, 0)
            .map_err(|_| ())?;
        Ok(Self {
            encoder,
            writer,
            pre_skip,
            input_rate: u64::from(input_rate),
            input_index: 0,
            next_output: 0,
            previous: None,
            pending: Vec::with_capacity(FRAME),
            packet: None,
            encoded_samples: 0,
            samples: 0,
            peaks: Vec::new(),
            peak: 0.0,
            last_peak: 0.0,
            max_samples: MAX_SAMPLES,
        })
    }

    pub fn set_limit(&mut self, samples: u64) {
        self.max_samples = samples.min(MAX_SAMPLES);
    }

    /// Accept interleaved input and mix all channels before resampling.
    pub fn push(&mut self, input: &[f32], channels: usize) -> Result<bool, ()> {
        if channels == 0 || !input.len().is_multiple_of(channels) {
            return Err(());
        }
        for frame in input.chunks_exact(channels) {
            let sample = frame
                .iter()
                .copied()
                .map(|s| {
                    if s.is_finite() {
                        s.clamp(-1.0, 1.0)
                    } else {
                        0.0
                    }
                })
                .sum::<f32>()
                / channels as f32;
            let previous = self.previous.unwrap_or(sample);
            let end = self.input_index * RATE;
            while self.next_output <= end {
                if self.samples >= self.max_samples {
                    return Ok(true);
                }
                let start = self.input_index.saturating_sub(1) * RATE;
                let fraction = if self.input_index == 0 {
                    1.0
                } else {
                    (self.next_output - start) as f32 / RATE as f32
                };
                let value = previous + (sample - previous) * fraction;
                self.push_sample(value)?;
                self.next_output += self.input_rate;
            }
            self.previous = Some(sample);
            self.input_index += 1;
        }
        Ok(self.samples >= self.max_samples)
    }

    fn push_sample(&mut self, sample: f32) -> Result<(), ()> {
        self.peak = self.peak.max(sample.abs());
        self.samples += 1;
        if self.samples.is_multiple_of(4_800) {
            self.peaks.push(self.peak);
            self.last_peak = self.peak;
            self.peak = 0.0;
        }
        self.pending.push(sample);
        if self.pending.len() == FRAME {
            self.encode_frame()?;
        }
        Ok(())
    }

    fn encode_frame(&mut self) -> Result<(), ()> {
        let packet = self
            .encoder
            .encode_vec_float(&self.pending, 4000)
            .map_err(|_| ())?;
        self.pending.clear();
        self.encoded_samples += FRAME as u64;
        if let Some((previous, granule)) = self.packet.replace((packet, self.encoded_samples)) {
            self.writer
                .write_packet(previous, 1, PacketWriteEndInfo::NormalPacket, granule)
                .map_err(|_| ())?;
        }
        Ok(())
    }

    pub fn elapsed_ms(&self) -> u64 {
        self.samples * 1000 / RATE
    }
    pub fn level(&self) -> u8 {
        (self.last_peak.max(self.peak) * 100.0)
            .round()
            .clamp(0.0, 100.0) as u8
    }

    pub fn finish(mut self) -> Result<EncodedVoice, ()> {
        if self.samples == 0 {
            return Err(());
        }
        if !self.samples.is_multiple_of(4_800) {
            self.peaks.push(self.peak);
        }
        let target = self.samples + u64::from(self.pre_skip);
        while self.encoded_samples < target {
            self.pending.resize(FRAME, 0.0);
            self.encode_frame()?;
        }
        let (packet, _) = self.packet.take().ok_or(())?;
        self.writer
            .write_packet(packet, 1, PacketWriteEndInfo::EndStream, target)
            .map_err(|_| ())?;
        let waveform = (0..64)
            .map(|i| {
                let start = i * self.peaks.len() / 64;
                let end = ((i + 1) * self.peaks.len() / 64)
                    .max(start + 1)
                    .min(self.peaks.len());
                (self.peaks[start..end]
                    .iter()
                    .copied()
                    .fold(0.0f32, f32::max)
                    * 100.0)
                    .round() as u8
            })
            .collect();
        Ok(EncodedVoice {
            bytes: self.writer.into_inner(),
            samples: self.samples,
            waveform,
        })
    }
}
