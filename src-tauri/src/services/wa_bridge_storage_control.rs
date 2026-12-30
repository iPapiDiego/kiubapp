//! Estado publicado del almacenamiento y esperas despertadas solo por reintentos posteriores.
use super::SupervisorHost;
use crate::services::data_key;
use serde_json::{json, Value};
use std::{
    sync::{
        atomic::{AtomicBool, Ordering},
        Condvar, Mutex,
    },
    time::{Duration, Instant},
};

#[derive(Default)]
pub(super) struct StorageControl {
    pub(super) state: Mutex<Option<Value>>,
    pub(super) retry: Condvar,
    pub(super) generation: Mutex<u64>,
    /// Generación en el momento de publicar el último estado; despierta solo reintentos posteriores.
    published: Mutex<u64>,
}

impl StorageControl {
    pub(super) fn publish(&self, host: &dyn SupervisorHost, phase: &str, code: Option<&str>) {
        self.publish_value(host, phase, code, None);
    }
    pub(super) fn publish_restore(
        &self,
        host: &dyn SupervisorHost,
        phase: &str,
        restore: Option<&str>,
    ) {
        self.publish_value(host, phase, None, restore);
    }
    fn publish_value(
        &self,
        host: &dyn SupervisorHost,
        phase: &str,
        code: Option<&str>,
        restore: Option<&str>,
    ) {
        if matches!(phase, "error" | "key_error") {
            crate::services::failure_report::record(code.unwrap_or("other"));
        }
        let value = match code {
            Some(code) => json!({"phase": phase, "code": code}),
            None => match restore {
                Some(restore) => json!({"phase": phase, "restore": restore}),
                None => json!({"phase": phase}),
            },
        };
        {
            let generation = match self.generation.lock() {
                Ok(guard) => guard,
                Err(poisoned) => poisoned.into_inner(),
            };
            let mut state = match self.state.lock() {
                Ok(guard) => guard,
                Err(poisoned) => poisoned.into_inner(),
            };
            *state = Some(value.clone());
            let mut published = match self.published.lock() {
                Ok(guard) => guard,
                Err(poisoned) => poisoned.into_inner(),
            };
            *published = *generation;
        }
        host.emit("wa://storage", value);
        if phase == "ready" {
            host.ready();
        }
    }
    pub(super) fn wake(&self) {
        if let Ok(_guard) = self.generation.lock() {
            self.retry.notify_all();
        }
    }
    pub(super) fn should_wait(&self) -> bool {
        self.state
            .lock()
            .ok()
            .and_then(|v| {
                v.as_ref()
                    .and_then(|v| v.get("code"))
                    .and_then(Value::as_str)
                    .map(str::to_owned)
            })
            .is_some_and(|code| !data_key::retries_automatically(&code))
    }
    pub(super) fn code(&self) -> Option<String> {
        self.state
            .lock()
            .ok()
            .and_then(|state| state.as_ref()?.get("code")?.as_str().map(str::to_owned))
    }
    pub(super) fn start_over_code(&self) -> Option<String> {
        let state = self.state.lock().ok()?;
        let value = state.as_ref()?;
        let phase = value.get("phase").and_then(Value::as_str)?;
        if !matches!(phase, "error" | "key_error") {
            return None;
        }
        value.get("code").and_then(Value::as_str).map(str::to_owned)
    }
    #[cfg(test)]
    pub(super) fn wait(&self, stopping: &AtomicBool, seen: &mut u64) {
        if let Ok(mut generation) = self.generation.lock() {
            while *generation == *seen && !stopping.load(Ordering::Acquire) {
                match self.retry.wait(generation) {
                    Ok(next) => generation = next,
                    Err(_) => return,
                }
            }
            *seen = *generation;
        }
    }
    pub(super) fn wait_published(&self, stopping: &AtomicBool) {
        let mut generation = match self.generation.lock() {
            Ok(guard) => guard,
            Err(poisoned) => poisoned.into_inner(),
        };
        loop {
            if stopping.load(Ordering::Acquire) {
                return;
            }
            let published = match self.published.lock() {
                Ok(guard) => *guard,
                Err(poisoned) => *poisoned.into_inner(),
            };
            if *generation != published {
                return;
            }
            generation = match self.retry.wait(generation) {
                Ok(next) => next,
                Err(_) => return,
            };
        }
    }
    pub(super) fn backoff(&self, stopping: &AtomicBool, delay: Duration, snapshot: bool) {
        let mut generation = match self.generation.lock() {
            Ok(guard) => guard,
            Err(poisoned) => poisoned.into_inner(),
        };
        if snapshot {
            let mut published = match self.published.lock() {
                Ok(guard) => guard,
                Err(poisoned) => poisoned.into_inner(),
            };
            *published = *generation;
        }
        let deadline = Instant::now() + delay;
        loop {
            if stopping.load(Ordering::Acquire) {
                return;
            }
            let published = match self.published.lock() {
                Ok(guard) => *guard,
                Err(poisoned) => *poisoned.into_inner(),
            };
            if *generation != published {
                return;
            }
            let now = Instant::now();
            if now >= deadline {
                return;
            }
            let slice = deadline.saturating_duration_since(now);
            generation = match self.retry.wait_timeout(generation, slice) {
                Ok((guard, _)) => guard,
                Err(_) => return,
            };
        }
    }
}
