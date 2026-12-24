//! Niveles de un Ogg/Opus ya descargado, para audios que no traen forma de onda.
use ogg::reading::PacketReader;
use opus::{Channels, Decoder};
use std::io::{Read, Seek};

const BARS: usize = 64;
/// 100 ms a 48 kHz, la misma ventana que usa el codificador de notas de voz.
const WINDOW: usize = 4_800;
/// 15 minutos; más allá no se calcula.
const MAX_SAMPLES: usize = 48_000 * 60 * 15;
/// 120 ms, el paquete Opus más largo.
const MAX_FRAME: usize = 5_760;

/// Devuelve hasta 64 picos (0–100), o `None` si no es un Ogg/Opus legible.
pub fn ogg_opus_waveform(source: impl Read + Seek) -> Option<Vec<u8>> {
    let mut reader = PacketReader::new(source);
    let head = reader.read_packet().ok()??;
    if head.data.len() < 19 || !head.data.starts_with(b"OpusHead") {
        return None;
    }
    // El decodificador en mono también mezcla flujos estéreo.
    let mut decoder = Decoder::new(48_000, Channels::Mono).ok()?;
    reader.read_packet().ok()??;
    let mut frame = vec![0.0f32; MAX_FRAME];
    let (mut peaks, mut peak, mut filled, mut total) = (Vec::new(), 0.0f32, 0usize, 0usize);
    while let Ok(Some(packet)) = reader.read_packet() {
        let count = decoder.decode_float(&packet.data, &mut frame, false).ok()?;
        total += count;
        if total > MAX_SAMPLES {
            return None;
        }
        for sample in &frame[..count] {
            peak = peak.max(sample.abs());
            filled += 1;
            if filled == WINDOW {
                peaks.push(peak);
                (peak, filled) = (0.0, 0);
            }
        }
    }
    if filled > 0 {
        peaks.push(peak);
    }
    bars(&peaks)
}

fn bars(peaks: &[f32]) -> Option<Vec<u8>> {
    if peaks.is_empty() {
        return None;
    }
    let count = peaks.len().min(BARS);
    Some(
        (0..count)
            .map(|i| {
                let (start, end) = (i * peaks.len() / count, (i + 1) * peaks.len() / count);
                let max = peaks[start..end].iter().copied().fold(0.0f32, f32::max);
                (max.min(1.0) * 100.0).round() as u8
            })
            .collect(),
    )
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::services::voice::encoder::VoiceEncoder;
    use std::io::Cursor;

    #[test]
    fn decoded_levels_follow_the_recorded_loudness() {
        let mut encoder = VoiceEncoder::new(48_000).unwrap();
        // Dos segundos: el primero casi en silencio, el segundo fuerte.
        let samples: Vec<f32> = (0..96_000)
            .map(|i| {
                let gain = if i < 48_000 { 0.02 } else { 0.8 };
                (i as f32 * 0.04).sin() * gain
            })
            .collect();
        encoder.push(&samples, 1).unwrap();
        let voice = encoder.finish().unwrap();
        let levels = ogg_opus_waveform(Cursor::new(voice.bytes)).unwrap();
        assert!(!levels.is_empty() && levels.len() <= BARS);
        assert!(
            levels[2] < 15 && levels[levels.len() - 3] > 60,
            "{levels:?}"
        );
    }

    #[test]
    fn unreadable_data_yields_nothing() {
        assert!(ogg_opus_waveform(Cursor::new(b"not an ogg".to_vec())).is_none());
    }
}
