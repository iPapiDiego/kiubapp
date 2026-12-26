//! Coordinación privada de borradores pendientes.

#[path = "drafts_logout.rs"]
mod logout;
#[cfg(test)]
use logout::await_logout;

use crate::services::wa_bridge::WaBridge;
use serde::{Deserialize, Serialize};
use std::{
    collections::{HashMap, VecDeque},
    sync::{Arc, Condvar, Mutex},
    time::{Duration, Instant},
};

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct DraftMention {
    pub start: usize,
    pub end: usize,
    pub label: String,
    pub jid: String,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Draft {
    pub chat_jid: String,
    pub text: String,
    pub mentions: Vec<DraftMention>,
}

#[derive(Default)]
struct DraftState {
    generation: u64,
    revisions: HashMap<String, u64>,
    pending: HashMap<String, Draft>,
    order: VecDeque<String>,
    eviction_floor: u64,
    blocked: bool,
    logging_out: bool,
    reset_deferred: bool,
}
impl DraftState {
    fn update(&mut self, generation: u64, revision: u64, draft: Draft) -> bool {
        if self.blocked
            || self.logging_out
            || generation != self.generation
            || revision <= self.eviction_floor
            || self
                .revisions
                .get(&draft.chat_jid)
                .is_some_and(|old| revision <= *old)
        {
            return false;
        }
        self.order.retain(|jid| jid != &draft.chat_jid);
        self.order.push_back(draft.chat_jid.clone());
        self.revisions.insert(draft.chat_jid.clone(), revision);
        self.pending.insert(draft.chat_jid.clone(), draft);
        while self.order.len() > 500 {
            if let Some(oldest) = self.order.pop_front() {
                if let Some(old_revision) = self.revisions.remove(&oldest) {
                    self.eviction_floor = self.eviction_floor.max(old_revision);
                }
                self.pending.remove(&oldest);
            }
        }
        true
    }
    fn is_current(&self, jid: &str, generation: u64, revision: u64) -> bool {
        self.generation == generation && self.revisions.get(jid) == Some(&revision)
    }
    #[cfg(test)]
    fn pending(&self, jid: &str) -> Option<&Draft> {
        self.pending.get(jid)
    }
    fn reset(&mut self) {
        self.blocked = true;
        self.generation = self.generation.wrapping_add(1);
        self.revisions.clear();
        self.pending.clear();
        self.order.clear();
        self.eviction_floor = 0;
    }
}

/// Serializa las escrituras de borradores y conserva solo cambios pendientes.
#[derive(Default)]
pub struct DraftService {
    inner: Mutex<DraftState>,
    writer: Mutex<()>,
    flushing: Mutex<usize>,
    flushed: Condvar,
    reading: Mutex<bool>,
    read_done: Condvar,
}

/// Turno único de lectura: con el sidecar atascado solo queda un hilo esperando.
struct ReadTurn(Arc<DraftService>);
impl Drop for ReadTurn {
    fn drop(&mut self) {
        if let Ok(mut busy) = self.0.reading.lock() {
            *busy = false;
        }
        self.0.read_done.notify_one();
    }
}

impl DraftService {
    pub fn generation(&self) -> Option<u64> {
        self.inner
            .lock()
            .ok()
            .and_then(|s| (!s.blocked && !s.logging_out).then_some(s.generation))
    }

    pub fn session(&self) -> Option<(u64, u64)> {
        self.inner.lock().ok().and_then(|state| {
            (!state.blocked && !state.logging_out).then(|| {
                (
                    state.generation,
                    state
                        .revisions
                        .values()
                        .copied()
                        .max()
                        .unwrap_or(0)
                        .max(state.eviction_floor),
                )
            })
        })
    }

    pub fn resume(&self) {
        if let Ok(mut state) = self.inner.lock() {
            if !state.logging_out {
                state.blocked = false;
            }
        }
    }

    pub fn queue(
        self: &Arc<Self>,
        bridge: Arc<WaBridge>,
        generation: u64,
        revision: u64,
        draft: Draft,
        immediate: bool,
    ) -> bool {
        let jid = draft.chat_jid.clone();
        let accepted = self
            .inner
            .lock()
            .is_ok_and(|mut state| state.update(generation, revision, draft));
        if accepted {
            let service = self.clone();
            tauri::async_runtime::spawn(async move {
                if !immediate {
                    tokio::time::sleep(Duration::from_millis(500)).await;
                }
                let _ = tauri::async_runtime::spawn_blocking(move || {
                    service.flush_one(&bridge, &jid, generation, revision)
                })
                .await;
            });
        }
        accepted
    }

    fn flush_one(&self, bridge: &WaBridge, jid: &str, generation: u64, expected: u64) {
        let Ok(_writer) = self.writer.lock() else {
            return;
        };
        let snapshot = self.inner.lock().ok().and_then(|state| {
            // Con un cierre de sesión en curso no se cuela ningún guardado.
            if state.logging_out || !state.is_current(jid, generation, expected) {
                return None;
            }
            Some((expected, state.pending.get(jid)?.clone()))
        });
        let Some((revision, draft)) = snapshot else {
            return;
        };
        let args = match serde_json::to_value(&draft) {
            Ok(value) => value,
            Err(_) => return,
        };
        let (cmd, args) = if draft.text.is_empty() {
            ("draft_delete", serde_json::json!({"chat_jid":jid}))
        } else {
            ("draft_put", args)
        };
        if bridge.request(cmd, args).is_ok() {
            if let Ok(mut state) = self.inner.lock() {
                if state.generation == generation && state.revisions.get(jid) == Some(&revision) {
                    state.pending.remove(jid);
                }
            }
        }
    }

    /// `None` si no llegó a tiempo. Ser lento es normal (historial, arranque), así
    /// que leer nunca reinicia el sidecar.
    pub fn read(
        self: &Arc<Self>,
        bridge: Arc<WaBridge>,
        jid: String,
        generation: u64,
    ) -> Option<serde_json::Value> {
        let deadline = Instant::now() + Duration::from_secs(2);
        let turn = self.read_turn(deadline)?;
        let (send, recv) = std::sync::mpsc::sync_channel(1);
        std::thread::spawn(move || {
            let result = turn.0.read_until(&bridge, &jid, generation, deadline);
            drop(turn);
            let _ = send.send(result);
        });
        recv.recv_timeout(deadline.saturating_duration_since(Instant::now()))
            .ok()
            .flatten()
    }

    fn read_turn(self: &Arc<Self>, deadline: Instant) -> Option<ReadTurn> {
        let busy = self.reading.lock().ok()?;
        let wait = deadline.saturating_duration_since(Instant::now());
        let (mut busy, _) = self
            .read_done
            .wait_timeout_while(busy, wait, |busy| *busy)
            .ok()?;
        if *busy {
            return None;
        }
        *busy = true;
        Some(ReadTurn(self.clone()))
    }

    fn read_until(
        &self,
        bridge: &WaBridge,
        jid: &str,
        generation: u64,
        deadline: Instant,
    ) -> Option<serde_json::Value> {
        let pending = self.flushing.lock().ok()?;
        let (pending, _) = self
            .flushed
            .wait_timeout_while(
                pending,
                deadline.saturating_duration_since(Instant::now()),
                |n| *n > 0,
            )
            .ok()?;
        if *pending > 0 {
            return None;
        }
        drop(pending);
        let _writer = loop {
            match self.writer.try_lock() {
                Ok(guard) => break guard,
                Err(std::sync::TryLockError::Poisoned(_)) => return None,
                Err(std::sync::TryLockError::WouldBlock) => {
                    if Instant::now() >= deadline {
                        return None;
                    }
                    std::thread::sleep(Duration::from_millis(10));
                }
            }
        };
        {
            let state = self.inner.lock().ok()?;
            if state.generation != generation || state.blocked || state.logging_out {
                return None;
            }
            if let Some(draft) = state.pending.get(jid) {
                return serde_json::to_value(draft).ok();
            }
        }
        let remaining = deadline.saturating_duration_since(Instant::now());
        if remaining.is_zero() {
            return None;
        }
        bridge
            .request_draft("draft_get", serde_json::json!({"chat_jid":jid}), remaining)
            .ok()
    }

    fn take_pending(&self) -> Vec<(u64, u64, Draft)> {
        let Ok(mut state) = self.inner.lock() else {
            return Vec::new();
        };
        let generation = state.generation;
        let drafts = std::mem::take(&mut state.pending);
        drafts
            .into_iter()
            .filter_map(|(jid, draft)| {
                state
                    .revisions
                    .get(&jid)
                    .map(|revision| (generation, *revision, draft))
            })
            .collect()
    }

    fn write_detached(
        &self,
        drafts: Vec<(u64, u64, Draft)>,
        deadline: Instant,
        mut write: impl FnMut(&str, serde_json::Value, Duration),
    ) -> bool {
        for (generation, revision, draft) in drafts {
            let _writer = loop {
                // El cierre de sesión retiene `writer`: no se espera por él.
                if self.keep_for_logout(generation, revision, &draft) {
                    break None;
                }
                match self.writer.try_lock() {
                    Ok(guard) => break Some(guard),
                    Err(std::sync::TryLockError::Poisoned(_)) => return false,
                    Err(std::sync::TryLockError::WouldBlock) => {
                        if Instant::now() >= deadline {
                            return false;
                        }
                        std::thread::sleep(Duration::from_millis(10));
                    }
                }
            };
            if _writer.is_none() || self.keep_for_logout(generation, revision, &draft) {
                continue;
            }
            let remaining = deadline.saturating_duration_since(Instant::now());
            if remaining.is_zero() {
                return false;
            }
            let valid = self.inner.lock().is_ok_and(|state| {
                state.generation == generation
                    && state.revisions.get(&draft.chat_jid) == Some(&revision)
            });
            if !valid {
                continue;
            }
            let (cmd, args) = if draft.text.is_empty() {
                (
                    "draft_delete",
                    serde_json::json!({"chat_jid":draft.chat_jid}),
                )
            } else {
                ("draft_put", serde_json::json!(draft))
            };
            write(cmd, args, remaining);
        }
        true
    }

    /// Devuelve el borrador a la cola mientras el cierre de sesión no se confirme.
    fn keep_for_logout(&self, generation: u64, revision: u64, draft: &Draft) -> bool {
        let Ok(mut state) = self.inner.lock() else {
            return false;
        };
        if !state.logging_out {
            return false;
        }
        if state.generation == generation && state.revisions.get(&draft.chat_jid) == Some(&revision)
        {
            state.pending.insert(draft.chat_jid.clone(), draft.clone());
        }
        true
    }

    /// Tras bloquear, retira el texto de la memoria compartida y vacía en segundo plano.
    pub fn flush_background(self: &Arc<Self>, bridge: Arc<WaBridge>) {
        if let Ok(mut n) = self.flushing.lock() {
            *n += 1;
        } else {
            return;
        }
        let drafts = self.take_pending();
        let service = self.clone();
        let deadline = Instant::now() + Duration::from_secs(2);
        std::thread::spawn(move || {
            service.write_detached(drafts, deadline, |cmd, args, remaining| {
                let _ = bridge.request_draft(cmd, args, remaining);
            });
            if let Ok(mut n) = service.flushing.lock() {
                *n -= 1;
                service.flushed.notify_all();
            }
        });
    }

    /// Al salir, espera como máximo dos segundos antes de detener el sidecar.
    pub fn flush_exit(self: &Arc<Self>, bridge: Arc<WaBridge>) -> bool {
        let deadline = Instant::now() + Duration::from_secs(2);
        let drafts = self.take_pending();
        let service = self.clone();
        let (send, recv) = std::sync::mpsc::sync_channel(1);
        std::thread::spawn(move || {
            let ready = service
                .flushing
                .lock()
                .ok()
                .and_then(|pending| {
                    service
                        .flushed
                        .wait_timeout_while(
                            pending,
                            deadline.saturating_duration_since(Instant::now()),
                            |n| *n > 0,
                        )
                        .ok()
                })
                .is_some_and(|(pending, _)| *pending == 0);
            let completed = ready
                && service.write_detached(drafts, deadline, |cmd, args, remaining| {
                    let _ = bridge.request_draft(cmd, args, remaining);
                });
            let _ = send.send(completed);
        });
        recv.recv_timeout(deadline.saturating_duration_since(Instant::now()))
            .unwrap_or(false)
    }

    /// Descarta cambios pendientes de la cuenta anterior.
    pub fn reset(&self) {
        if let Ok(mut state) = self.inner.lock() {
            if state.logging_out {
                state.reset_deferred = true;
            } else {
                state.reset();
            }
        }
    }
}

#[cfg(test)]
#[path = "drafts_tests.rs"]
mod tests;

#[cfg(test)]
#[path = "drafts_blocked_tests.rs"]
mod blocked_tests;

#[cfg(test)]
#[path = "drafts_logout_timeout_tests.rs"]
mod logout_timeout_tests;

#[cfg(test)]
#[path = "drafts_logout_gate_tests.rs"]
mod logout_gate_tests;
