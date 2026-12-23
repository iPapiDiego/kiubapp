//! Reglas puras del aviso nativo de llamada entrante.
use crate::services::notifications_rules::{NotificationText, GENERIC_TITLE};
use crate::services::wa_protocol::valid_chat_jid;
use serde_json::Value;

/// Cuerpo común: la app avisa, pero la llamada se contesta en el teléfono.
const ANSWER_HINT: &str = "Contesta en tu teléfono";

/// Datos mínimos de `call_incoming`.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct CallNotice {
    pub call_id: String,
    pub chat_jid: String,
    pub name: String,
    pub video: bool,
    pub muted: bool,
}

/// Contexto no sensible para decidir y redactar el aviso.
pub struct CallContext {
    pub enabled: bool,
    pub show_content: bool,
    pub locked: bool,
    pub window_focused: bool,
}

/// Lee y valida el identificador de llamada de `call_incoming` o `call_ended`.
pub fn call_id(data: &Value) -> Option<String> {
    let id = data.get("call_id")?.as_str()?;
    (!id.is_empty() && id.len() <= 256).then(|| id.to_string())
}

impl CallNotice {
    pub fn from_event(data: &Value) -> Option<Self> {
        let chat_jid = data.get("chat_jid")?.as_str()?;
        if !valid_chat_jid(chat_jid) {
            return None;
        }
        Some(Self {
            call_id: call_id(data)?,
            chat_jid: chat_jid.to_string(),
            name: data
                .get("name")
                .and_then(Value::as_str)
                .unwrap_or("")
                .chars()
                .filter(|c| !c.is_control())
                .take(80)
                .collect(),
            video: data.get("kind").and_then(Value::as_str) == Some("video"),
            muted: data.get("muted").and_then(Value::as_bool).unwrap_or(false),
        })
    }
}

/// Texto del aviso, o `None` si no debe haberlo. Con la ventana enfocada y sin
/// bloqueo basta el aviso en pantalla. Bloqueada o sin contenido no hay nombre.
pub fn call_text(notice: &CallNotice, ctx: &CallContext) -> Option<NotificationText> {
    if !ctx.enabled || notice.muted || (ctx.window_focused && !ctx.locked) {
        return None;
    }
    let kind = if notice.video {
        "Videollamada entrante"
    } else {
        "Llamada entrante"
    };
    let name = notice.name.trim();
    if ctx.locked || !ctx.show_content || name.is_empty() {
        return Some(NotificationText {
            title: GENERIC_TITLE.to_string(),
            body: format!("{kind}. {ANSWER_HINT}"),
        });
    }
    Some(NotificationText {
        title: name.to_string(),
        body: format!("{kind}. {ANSWER_HINT}"),
    })
}

/// Identificador del aviso, para retirarlo cuando la llamada termine.
pub fn notification_id(call_id: &str) -> String {
    format!("call:{call_id}")
}

/// Solo sonido: con la ventana enfocada el aviso visual ya está en pantalla.
pub fn sound_only(notice: &CallNotice, ctx: &CallContext) -> bool {
    ctx.enabled && !notice.muted && ctx.window_focused && !ctx.locked
}

/// Texto de la llamada que terminó sin contestar ni rechazar. Mismas reglas de
/// nombre, bloqueo, silencio y ajustes que la entrante; va sin sonido.
pub fn missed_text(notice: &CallNotice, ctx: &CallContext) -> Option<NotificationText> {
    let incoming = call_text(notice, ctx)?;
    let body = if notice.video {
        "Videollamada perdida"
    } else {
        "Llamada perdida"
    };
    Some(NotificationText {
        title: incoming.title,
        body: body.to_string(),
    })
}

/// Lo que pide `call_ended` a los avisos nativos.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct CallEnd {
    pub call_id: String,
    /// Aviso de perdida a mostrar.
    pub missed: Option<CallNotice>,
    /// El registro completo dice que no se perdió: sobra el aviso anterior.
    pub retract_missed: bool,
}

impl CallEnd {
    pub fn from_event(data: &Value) -> Option<Self> {
        let call_id = call_id(data)?;
        let missed = data.get("missed").and_then(Value::as_bool);
        let reason = data.get("reason").and_then(Value::as_str);
        Some(Self {
            call_id,
            missed: (reason == Some("terminated") && missed == Some(true))
                .then(|| CallNotice::from_event(data))
                .flatten(),
            retract_missed: reason == Some("logged") && missed == Some(false),
        })
    }
}

/// Identificador del aviso de llamada perdida.
pub fn missed_id(call_id: &str) -> String {
    format!("missed:{call_id}")
}

#[cfg(test)]
#[path = "notifications_calls_tests.rs"]
mod tests;
