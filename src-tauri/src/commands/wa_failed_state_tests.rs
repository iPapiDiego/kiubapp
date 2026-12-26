use super::*;
use std::path::PathBuf;

fn outgoing(id: &str) -> Outgoing {
    Outgoing {
        item: Item {
            path: PathBuf::from("/synthetic.pdf"),
            name: "synthetic.pdf".into(),
            kind: "document",
            size: 1,
            preview: None,
        },
        chat_jid: "123@s.whatsapp.net".into(),
        caption: None,
        reply_to: None,
        client_id: id.into(),
        mentions: Vec::new(),
    }
}

/// Un fallido que ya está en memoria se puede volver a listar: la interfaz pudo
/// descartar la primera respuesta al cambiar de chat.
#[test]
fn a_known_failure_is_not_in_flight() {
    let mut state = DropState::default();
    state.stash(outgoing("a"), 0);
    assert!(!state.in_flight("a"));
    assert!(state.has_retry("a"));
    assert!(state.take_retry("a").is_some());
    assert!(state.in_flight("a"));
}

#[test]
fn a_send_still_running_stays_in_flight_after_locking() {
    let mut state = DropState::default();
    state.stash(outgoing("a"), 0);
    let running = state.take_retry("a").unwrap();
    state.purge();
    assert!(state.in_flight("a"), "no debe recuperarse como fallido");
    state.stash(running, 0);
    assert!(!state.in_flight("a"));
    assert!(!state.has_retry("a"), "tras bloquear no vuelve a memoria");
}
