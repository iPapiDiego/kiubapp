//! N8 (arranques rotos son `other`) y N9 (la espera creciente se interrumpe).
use super::*;
use serde_json::json;
use std::{process::Command, time::Instant};

fn published_conflict(rig: &Rig) -> bool {
    rig.emitted(json!({"phase":"error", "code":"conflict"}))
}

#[test]
fn n8_broken_starts_are_other_never_conflict_and_are_retried() {
    for mode in ["silent", "early", "badphase", "badcode"] {
        let rig = Rig::new(&format!("{mode} - 0"), Store::known());
        rig.wait_status("error", "other");
        wait_for("reintento con espera", || rig.launches() >= 2);
        assert!(!published_conflict(&rig), "{mode} publicó conflict");
    }
}

#[test]
fn n9_a_program_that_cannot_be_launched_is_other_and_is_retried() {
    let rig = Rig::with_command(Temp::new(), Store::known(), || {
        Command::new("/nonexistent/wa-sidecar")
    });
    rig.wait_status("error", "other");
    wait_for("reintento con espera", || {
        rig.commands.load(Ordering::SeqCst) >= 2
    });
    assert!(rig.emitted(json!({"phase":"error", "code":"other"})));
}

/// Tres arranques fallidos: el supervisor queda en la espera de 4 s.
fn in_long_backoff() -> Rig {
    let rig = Rig::new("error busy 0", Store::known());
    wait_for("tercer arranque", || rig.launches() == 3);
    thread::sleep(Duration::from_millis(500));
    assert_eq!(rig.launches(), 3, "la espera debe ser creciente");
    rig
}

#[test]
fn n9_retry_interrupts_the_backoff() {
    let rig = in_long_backoff();
    let asked = Instant::now();
    rig.bridge.storage_retry();
    wait_for("cuarto arranque", || rig.launches() == 4);
    assert!(
        asked.elapsed() < Duration::from_millis(1500),
        "esperó el plazo completo"
    );
}

#[test]
fn n9_closing_the_app_interrupts_the_backoff() {
    let mut rig = in_long_backoff();
    let asked = Instant::now();
    rig.bridge.shutdown_without_request();
    rig.join();
    assert!(
        asked.elapsed() < Duration::from_millis(1500),
        "el cierre esperó el plazo completo"
    );
    assert_eq!(rig.launches(), 3);
}
