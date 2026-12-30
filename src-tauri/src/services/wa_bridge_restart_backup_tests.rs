//! Reinicio de copia: proceso anterior, envío en vuelo y señal de reintento.
use super::super::supervisor_harness::{settle, wait_for, Rig, Store, Temp};
use crate::services::wa_bridge::BridgeError;
use serde_json::json;
use std::{fs, process::Command, thread};

const SCRIPT: &str = r#"
SCEN="$1"
if [ -f "$SCEN/pid" ]; then
  old=$(cat "$SCEN/pid")
  if kill -0 "$old" 2>/dev/null; then : > "$SCEN/overlap"; fi
fi
echo $$ > "$SCEN/pid"
echo x >> "$SCEN/launches"
printf '{"v":1,"event":"storage_state","data":{"phase":"ready"}}\n'
while read -r line; do
  case "$line" in
    *'"cmd":"send_text"'*) : > "$SCEN/sending" ;;
    *'"cmd":"shutdown"'*) exit 0 ;;
  esac
done
"#;

#[test]
fn reinicio_espera_proceso_anterior_interrumpe_envio_y_no_duplica() {
    let dir = Temp::new();
    fs::create_dir_all(dir.0.join("data")).unwrap();
    let script = dir.0.join("fake.sh");
    fs::write(&script, SCRIPT).unwrap();
    let scen = dir.0.clone();
    let rig = Rig::with_command(dir, Store::known(), move || {
        let mut command = Command::new("/bin/sh");
        command.arg(&script).arg(&scen);
        command
    });
    rig.ready();
    let bridge = rig.bridge.clone();
    let sent = thread::spawn(move || bridge.request("send_text", json!({})));
    wait_for("envío iniciado", || rig.marker("sending"));
    rig.bridge.restart_unresponsive();
    rig.bridge.storage_retry();
    wait_for("segundo proceso", || rig.launches() == 2);
    assert_eq!(sent.join().unwrap(), Err(BridgeError::Unavailable));
    assert!(!rig.marker("overlap"));
    settle();
    assert_eq!(rig.launches(), 2);
    assert!(!rig.bridge.sending());
}
