//! Pruebas nuevas de las correcciones: cierre atascado, reinicio con cierre escrito y candado de start_over.
use super::supervisor_harness::{wait_for, Rig, Store, Temp};
use super::*;
use crate::services::drafts::DraftService;
use serde_json::json;
use std::{
    os::fd::AsRawFd,
    process::Command,
    sync::{atomic::Ordering, mpsc, Arc},
    thread,
    time::Duration,
};

/// Llena la tubería de entrada del hijo (que no lee) sin bloquear al test.
fn fill_stdin(bridge: &WaBridge) {
    let slot = bridge.stdin.lock().expect("candado de stdin");
    let stdin = slot.as_ref().expect("stdin del sidecar");
    let fd = stdin.as_raw_fd();
    let flags = unsafe { libc::fcntl(fd, libc::F_GETFL) };
    assert!(flags >= 0);
    assert_eq!(
        unsafe { libc::fcntl(fd, libc::F_SETFL, flags | libc::O_NONBLOCK) },
        0
    );
    let chunk = [b'x'; 4096];
    let mut total = 0usize;
    loop {
        let written = unsafe { libc::write(fd, chunk.as_ptr().cast(), chunk.len()) };
        if written > 0 {
            total += written as usize;
        } else {
            break;
        }
    }
    assert_eq!(unsafe { libc::fcntl(fd, libc::F_SETFL, flags) }, 0);
    assert!(total > 0, "la tubería no llegó a llenarse");
}

#[test]
fn logout_blocked_on_a_full_pipe_still_restarts_the_sidecar() {
    let temp = Temp::new();
    let launches = temp.0.join("launches");
    let script = "echo x >> \"$1\"; exec sleep 30".to_owned();
    let rig = Rig::with_command(temp, Store::known(), move || {
        let mut command = Command::new("/bin/sh");
        command.arg("-c").arg(&script).arg("sh").arg(&launches);
        command
    });
    wait_for("primer arranque con stdin", || {
        rig.launches() == 1
            && rig
                .bridge
                .stdin
                .lock()
                .map(|slot| slot.is_some())
                .unwrap_or(false)
    });
    fill_stdin(&rig.bridge);
    let service = Arc::new(DraftService::default());
    let bridge = rig.bridge.clone();
    let (done_tx, done_rx) = mpsc::channel();
    let logout = thread::spawn(move || {
        let _ = done_tx.send(service.logout(bridge));
    });
    let result = done_rx
        .recv_timeout(Duration::from_secs(10))
        .expect("el cierre no volvió");
    assert!(
        result.is_err(),
        "el cierre no puede completarse si la orden ni siquiera salió"
    );
    wait_for("reinicio del sidecar atascado", || rig.launches() >= 2);
    let _ = logout.join();
}

#[test]
fn restart_unresponsive_after_written_logout_does_not_kill_the_sidecar() {
    let rig = Rig::new("ready - 2", Store::known());
    rig.ready();
    let bridge = rig.bridge.clone();
    let logout = thread::spawn(move || bridge.request("logout", json!({})));
    wait_for("orden de cierre escrita", || rig.marker("logout_started"));
    rig.bridge.restart_unresponsive();
    let result = logout.join().expect("hilo de cierre");
    assert!(result.is_ok(), "se mató al sidecar con el cierre en curso");
    assert!(rig.marker("logout_done"));
}

struct RestartWhenWritten {
    bridge: Arc<WaBridge>,
}

impl WriteGate for RestartWhenWritten {
    fn begin(&self) -> bool {
        true
    }
    fn written(&self) {
        self.bridge.restart_unresponsive();
    }
}

#[test]
fn written_gate_sees_the_logout_in_progress_before_notifying() {
    let rig = Rig::new("ready - 1", Store::known());
    rig.ready();
    let gate = RestartWhenWritten {
        bridge: rig.bridge.clone(),
    };
    let result = rig.bridge.request_gated("logout", json!({}), &gate);
    assert!(
        result.is_ok(),
        "el reinicio desde gate.written mató el cierre"
    );
    assert!(rig.marker("logout_done"));
}

#[test]
fn retry_during_move_does_not_launch_until_start_over_finishes() {
    let rig = Rig::new("error key 0", Store::known());
    rig.wait_status("error", "key");
    wait_for("sidecar detenido", || {
        rig.bridge
            .active
            .lock()
            .map(|active| !*active)
            .unwrap_or(false)
    });
    let data = rig.data();
    std::fs::create_dir_all(&data).expect("carpeta de datos");
    for name in ["session.db", "chats.db", "chats.db-wal"] {
        std::fs::write(data.join(name), [0xA7; 64]).expect("base sintética");
    }
    rig.mode("ready - 0");
    let bridge = rig.bridge.clone();
    let (paused_tx, paused_rx) = mpsc::channel();
    let (release_tx, release_rx) = mpsc::channel::<()>();
    let starter = bridge.clone();
    let handle = thread::spawn(move || {
        let mut calls = 0usize;
        starter.start_over_using(&mut |from: &std::path::Path, to: &std::path::Path| {
            calls += 1;
            if calls == 2 {
                let _ = paused_tx.send(());
                let _ = release_rx.recv();
            }
            std::fs::rename(from, to)
        })
    });
    paused_rx
        .recv_timeout(Duration::from_secs(5))
        .expect("no se detuvo a mitad del movimiento");
    assert!(
        bridge.storage_start_over().is_err(),
        "dos start_over no pueden correr a la vez"
    );
    assert_eq!(rig.launches(), 1);
    rig.bridge.storage_retry();
    thread::sleep(Duration::from_millis(700));
    assert_eq!(
        rig.launches(),
        1,
        "el sidecar se lanzó mientras se apartaban las bases"
    );
    assert_eq!(rig.commands.load(Ordering::SeqCst), 1);
    release_tx.send(()).expect("soltar el movimiento");
    handle
        .join()
        .expect("hilo de start_over")
        .expect("start_over debió terminar bien");
    rig.ready();
    assert_eq!(rig.launches(), 2);
    let folders = std::fs::read_dir(&data)
        .expect("carpeta de datos")
        .filter_map(|entry| {
            let name = entry.ok()?.file_name();
            name.to_str()?.starts_with("sin-clave-").then_some(name)
        })
        .count();
    assert_eq!(folders, 1);
}
