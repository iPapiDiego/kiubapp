//! Reglas puras de validación para encuestas, ubicación, contactos, stickers y estados.
//!
//! Solo dependen de `std` para poder probarse sin el puente ni Tauri. Los comandos
//! IPC las usan antes de hablar con el sidecar; el sidecar vuelve a validar.

use std::collections::HashSet;

/// Opciones máximas de una encuesta.
const MAX_POLL_OPTIONS: usize = 12;
/// Caracteres máximos de la pregunta de una encuesta.
const MAX_POLL_QUESTION: usize = 255;
/// Caracteres máximos de cada opción de una encuesta.
const MAX_POLL_OPTION: usize = 100;
/// Personas máximas que se pueden compartir como contactos.
const MAX_CONTACT_JIDS: usize = 10;
/// Caracteres máximos del nombre de una ubicación.
const MAX_LOCATION_NAME: usize = 100;
/// Caracteres máximos del pie de un estado con foto.
const MAX_STATUS_CAPTION: usize = 700;

/// Valida pregunta (1–255) y opciones (2–12, cada una de 1–100, recortadas y
/// distintas sin distinguir mayúsculas).
pub(crate) fn valid_poll(question: &str, options: &[String]) -> bool {
    let question = question.trim();
    let question_len = question.chars().count();
    if !(1..=MAX_POLL_QUESTION).contains(&question_len) {
        return false;
    }
    if !(2..=MAX_POLL_OPTIONS).contains(&options.len()) {
        return false;
    }
    let mut seen = HashSet::with_capacity(options.len());
    options.iter().all(|raw| {
        let option = raw.trim();
        let len = option.chars().count();
        (1..=MAX_POLL_OPTION).contains(&len) && seen.insert(option.to_lowercase())
    })
}

/// Valida los índices de un voto: 0–11 sin repetir; vacío retira el voto.
pub(crate) fn valid_vote(options: &[u8]) -> bool {
    if options.len() > MAX_POLL_OPTIONS {
        return false;
    }
    let mut seen = 0u16;
    options.iter().all(|&index| {
        let index = usize::from(index);
        if index >= MAX_POLL_OPTIONS {
            return false;
        }
        let bit = 1u16 << index;
        if seen & bit != 0 {
            return false;
        }
        seen |= bit;
        true
    })
}

/// Coordenadas finitas dentro de rango y nombre opcional de hasta 100 caracteres.
pub(crate) fn valid_location(latitude: f64, longitude: f64, name: Option<&str>) -> bool {
    coordinates_ok(latitude, longitude)
        && name.is_none_or(|value| value.chars().count() <= MAX_LOCATION_NAME)
}

fn coordinates_ok(latitude: f64, longitude: f64) -> bool {
    latitude.is_finite()
        && longitude.is_finite()
        && (-90.0..=90.0).contains(&latitude)
        && (-180.0..=180.0).contains(&longitude)
}

/// URL de búsqueda de Google Maps construida solo desde las coordenadas; nunca se
/// acepta una URL llegada de fuera. `None` si no son válidas.
pub(crate) fn maps_url(latitude: f64, longitude: f64) -> Option<String> {
    coordinates_ok(latitude, longitude).then(|| {
        format!("https://www.google.com/maps/search/?api=1&query={latitude}%2C{longitude}")
    })
}

fn valid_person_jid(jid: &str) -> bool {
    let Some((user, domain)) = jid.split_once('@') else {
        return false;
    };
    !user.is_empty()
        && user.len() <= 128
        && user.bytes().all(|byte| byte.is_ascii_digit())
        && matches!(domain, "s.whatsapp.net" | "lid")
}

/// Entre 1 y 10 personas distintas (número o LID), nunca grupos ni canales.
pub(crate) fn valid_contact_jids(jids: &[String]) -> bool {
    if !(1..=MAX_CONTACT_JIDS).contains(&jids.len()) {
        return false;
    }
    let mut seen = HashSet::with_capacity(jids.len());
    jids.iter()
        .all(|jid| valid_person_jid(jid) && seen.insert(jid.as_str()))
}

/// Identificador de sticker: SHA-256 en hexadecimal minúscula de 64 caracteres.
pub(crate) fn valid_sticker_id(id: &str) -> bool {
    id.len() == 64
        && id
            .bytes()
            .all(|byte| matches!(byte, b'0'..=b'9' | b'a'..=b'f'))
}

/// Pie opcional de un estado con foto: como máximo 700 caracteres.
pub(crate) fn valid_status_caption(caption: Option<&str>) -> bool {
    caption.is_none_or(|value| value.chars().count() <= MAX_STATUS_CAPTION)
}

/// Frase que explica a quién llega un estado según la privacidad de la cuenta.
pub(crate) fn status_audience_text(kind: &str, count: usize) -> String {
    match kind {
        "contacts" => "Lo verán tus contactos.".to_string(),
        "blacklist" if count > 0 => format!("Lo verán tus contactos, excepto {count}."),
        "blacklist" => "Lo verán tus contactos.".to_string(),
        "whitelist" if count == 1 => "Solo lo verá 1 contacto.".to_string(),
        "whitelist" => format!("Solo lo verán {count} contactos."),
        _ => "Lo verán según la privacidad de estados de tu cuenta.".to_string(),
    }
}

#[cfg(test)]
#[path = "wa_outgoing_rules_tests.rs"]
mod tests;
