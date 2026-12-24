//! Formato y duración de un archivo de sonido, leyendo solo sus cabeceras.

fn le32(b: &[u8], at: usize) -> Option<u32> {
    Some(u32::from_le_bytes(b.get(at..at + 4)?.try_into().ok()?))
}
fn be32(b: &[u8], at: usize) -> Option<u32> {
    Some(u32::from_be_bytes(b.get(at..at + 4)?.try_into().ok()?))
}

/// Recorre los bloques RIFF/IFF desde el byte 12.
fn chunks(
    b: &[u8],
    size: fn(&[u8], usize) -> Option<u32>,
) -> impl Iterator<Item = (&[u8], &[u8], usize)> {
    let mut at = 12;
    std::iter::from_fn(move || {
        let id = b.get(at..at + 4)?;
        let len = size(b, at + 4)? as usize;
        let body = &b[at + 8..b.len().min(at.saturating_add(8).saturating_add(len))];
        at = at.saturating_add(8 + len + (len & 1));
        Some((id, body, len))
    })
}

/// WAV con PCM, A-law o µ-law: los que admite `UNNotificationSound`.
fn wav(b: &[u8]) -> Option<f64> {
    let (mut rate, mut data) = (0u32, None);
    for (id, body, declared) in chunks(b, le32) {
        if id == b"fmt " {
            let format = u16::from_le_bytes(body.get(..2)?.try_into().ok()?);
            if !matches!(format, 1 | 6 | 7) {
                return None;
            }
            rate = le32(body, 8)?;
        } else if id == b"data" {
            // Cuenta lo declarado aunque el archivo esté recortado.
            data = Some(declared.max(body.len()));
        }
    }
    (rate > 0).then(|| data.map(|len| len as f64 / f64::from(rate)))?
}

/// Frecuencia de AIFF, en coma flotante de 80 bits.
fn extended(b: &[u8]) -> Option<f64> {
    let exponent = i32::from(u16::from_be_bytes(b.get(..2)?.try_into().ok()?) & 0x7fff);
    let mantissa = u64::from_be_bytes(b.get(2..10)?.try_into().ok()?);
    Some(mantissa as f64 * 2f64.powi(exponent - 16383 - 63))
}

fn aiff(b: &[u8]) -> Option<f64> {
    let (_, common, _) = chunks(b, be32).find(|(id, _, _)| *id == b"COMM")?;
    let frames = be32(common, 2)?;
    let rate = extended(common.get(8..18)?)?;
    (rate >= 1.0).then(|| f64::from(frames) / rate)
}

/// OGG (Opus o Vorbis): muestras de la última página entre la frecuencia.
#[cfg(not(target_os = "macos"))]
fn ogg(b: &[u8]) -> Option<f64> {
    let mut reader = ogg::reading::PacketReader::new(std::io::Cursor::new(b));
    let head = reader.read_packet().ok()??.data;
    let rate = if head.starts_with(b"OpusHead") {
        48_000.0
    } else if head.starts_with(b"\x01vorbis") {
        f64::from(le32(&head, 12)?)
    } else {
        return None;
    };
    let mut last = 0;
    while let Ok(Some(packet)) = reader.read_packet() {
        last = packet.absgp_page();
    }
    (rate > 0.0).then_some(last as f64 / rate)
}

/// Duración en segundos y extensión con la que guardarlo.
pub fn duration(bytes: &[u8]) -> Option<(f64, &'static str)> {
    let tag = bytes.get(..4)?;
    let form = bytes.get(8..12)?;
    if tag == b"RIFF" && form == b"WAVE" {
        return wav(bytes).map(|s| (s, "wav"));
    }
    if tag == b"FORM" && form == b"AIFF" {
        return aiff(bytes).map(|s| (s, "aiff"));
    }
    #[cfg(not(target_os = "macos"))]
    if tag == b"OggS" {
        return ogg(bytes).map(|s| (s, "ogg"));
    }
    None
}
