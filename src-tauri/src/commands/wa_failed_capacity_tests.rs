use super::*;
use std::path::PathBuf;

fn item() -> Item {
    Item {
        path: PathBuf::from("/synthetic.pdf"),
        name: "synthetic.pdf".into(),
        kind: "document",
        size: 1,
        preview: None,
    }
}
fn outgoing(id: String) -> Outgoing {
    Outgoing {
        item: item(),
        chat_jid: "123@s.whatsapp.net".into(),
        caption: None,
        reply_to: None,
        client_id: id,
        mentions: Vec::new(),
    }
}

#[test]
fn full_retry_queue_rejects_new_send_without_evicting_any_failure() {
    let mut state = DropState::default();
    for index in 0..MAX_RETRY {
        state.stash(outgoing(index.to_string()), 0);
    }
    state.add(vec![item()]);
    let batch = state.batch_id.clone().unwrap();
    let order = Order {
        index: 0,
        chat_jid: "123@s.whatsapp.net".into(),
        kind: "document".into(),
        caption: None,
        reply_to: None,
        client_id: "new".into(),
        mentions: Vec::new(),
    };
    assert!(!state.enqueue(&batch, vec![order]));
    assert!(state.take_retry("0").is_some());
}
