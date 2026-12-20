//! Contador de mensajes sin leer y decisión de avisos nativos.

/// Extrae el número de mensajes sin leer del título de la página.
///
/// Reconoce el prefijo `(N)`, por ejemplo `"(3) WhatsApp"`. Devuelve `0` si el
/// título está vacío o el prefijo no es un número, y limita el resultado a 999.
pub fn unread_from_title(title: &str) -> u32 {
    let Some(rest) = title.strip_prefix('(') else {
        return 0;
    };
    let mut count = 0u32;
    let mut seen_digit = false;
    for byte in rest.bytes() {
        if byte.is_ascii_digit() {
            seen_digit = true;
            count = (count * 10 + u32::from(byte - b'0')).min(999);
        } else if byte == b')' && seen_digit {
            return count;
        } else {
            return 0;
        }
    }
    0
}

/// Decide si corresponde mostrar un aviso nativo para el nuevo conteo.
///
/// Solo avisa cuando el número sube y la ventana no tiene el foco.
pub fn should_notify(previous: u32, current: u32, window_focused: bool) -> bool {
    current > previous && !window_focused
}

/// Genera el texto genérico del aviso, sin remitente ni contenido.
pub fn notification_body(count: u32) -> String {
    if count == 1 {
        "1 mensaje sin leer".to_string()
    } else {
        format!("{count} mensajes sin leer")
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_leading_count() {
        assert_eq!(unread_from_title("(3) WhatsApp"), 3);
        assert_eq!(unread_from_title("(12) Algo"), 12);
        assert_eq!(unread_from_title("(0) WhatsApp"), 0);
        assert_eq!(unread_from_title("(003) WhatsApp"), 3);
    }

    #[test]
    fn invalid_prefix_is_zero() {
        assert_eq!(unread_from_title("WhatsApp"), 0);
        assert_eq!(unread_from_title(""), 0);
        assert_eq!(unread_from_title("3 WhatsApp"), 0);
        assert_eq!(unread_from_title("(abc) WhatsApp"), 0);
        assert_eq!(unread_from_title("(-3) WhatsApp"), 0);
        assert_eq!(unread_from_title("(3 WhatsApp"), 0);
        assert_eq!(unread_from_title("() WhatsApp"), 0);
    }

    #[test]
    fn caps_large_counts_without_panicking() {
        assert_eq!(unread_from_title("(1000) WhatsApp"), 999);
        assert_eq!(unread_from_title("(4294967296) X"), 999);
        let huge_digits = format!("({}) X", "9".repeat(10_000));
        assert_eq!(unread_from_title(&huge_digits), 999);
        let huge_title = "x".repeat(10_000);
        assert_eq!(unread_from_title(&huge_title), 0);
    }

    #[test]
    fn notifies_only_on_increase_while_unfocused() {
        assert!(should_notify(2, 3, false));
        assert!(!should_notify(2, 3, true));
        assert!(!should_notify(3, 3, false));
        assert!(!should_notify(4, 3, false));
    }

    #[test]
    fn body_is_generic_spanish() {
        assert_eq!(notification_body(1), "1 mensaje sin leer");
        assert_eq!(notification_body(7), "7 mensajes sin leer");
        assert_eq!(notification_body(0), "0 mensajes sin leer");
    }
}
