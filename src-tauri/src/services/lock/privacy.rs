use crate::services::wa_bridge::WaBridge;
use std::sync::{
    mpsc::{self, SyncSender},
    Arc, Mutex, OnceLock,
};
use tauri::{AppHandle, Manager};

static NOTIFIER: OnceLock<Notifier> = OnceLock::new();

struct Notifier {
    latest: Arc<Mutex<Option<Arc<WaBridge>>>>,
    wake: SyncSender<()>,
}

impl Notifier {
    fn new() -> Self {
        let latest = Arc::new(Mutex::new(None::<Arc<WaBridge>>));
        let worker_latest = latest.clone();
        let (wake, rx) = mpsc::sync_channel(1);
        std::thread::spawn(move || {
            while rx.recv().is_ok() {
                let bridge = worker_latest.lock().ok().and_then(|mut item| item.take());
                if let Some(bridge) = bridge {
                    let _ = bridge.request("privacy_state", serde_json::json!({}));
                }
            }
        });
        Self { latest, wake }
    }
}

// Lock never waits for the sidecar; failure leaves no suspended state.
pub(crate) fn notify(app: &AppHandle) {
    let Some(bridge) = app.try_state::<Arc<WaBridge>>() else {
        return;
    };
    let notifier = NOTIFIER.get_or_init(Notifier::new);
    if let Ok(mut latest) = notifier.latest.lock() {
        *latest = Some(bridge.inner().clone());
        let _ = notifier.wake.try_send(());
    }
}
