//! Capture worker owns and drops the native stream on every exit path.
use super::{capture, encoder::VoiceEncoder, Control, Inner, VoiceStatus};
use crate::platform::voice_permission;
use std::sync::{
    atomic::{AtomicBool, Ordering},
    mpsc::{Receiver, RecvTimeoutError},
    Arc, Mutex,
};
use std::time::{Duration, Instant};

type Emit = Arc<dyn Fn(VoiceStatus) + Send + Sync>;
pub type Factory = Box<
    dyn FnOnce(Arc<AtomicBool>, Arc<AtomicBool>) -> Result<Box<dyn capture::Source>, &'static str>
        + Send,
>;

pub struct Context {
    pub id: u64,
    pub inner: Arc<Mutex<Inner>>,
    pub emit: Emit,
    pub control: Receiver<Control>,
    pub cancelled: Arc<AtomicBool>,
    pub paused: Arc<AtomicBool>,
    pub finishing: Arc<AtomicBool>,
    pub gate: Arc<Mutex<()>>,
}

pub fn run(context: Context, factory: Factory, needs_permission: bool) {
    let outcome = run_capture(&context, factory, needs_permission);
    if let Ok(mut state) = context.inner.lock() {
        state.busy = false;
        if state
            .session
            .as_ref()
            .is_some_and(|session| session.id == context.id)
        {
            if let Err(error) = outcome {
                state.session = None;
                state.status = VoiceStatus {
                    error: (error != "cancelled").then_some(error),
                    ..VoiceStatus::default()
                };
                (context.emit)(state.status.clone());
            }
        }
    }
}

fn run_capture(
    context: &Context,
    factory: Factory,
    needs_permission: bool,
) -> Result<(), &'static str> {
    let Context {
        id,
        inner,
        emit,
        control,
        cancelled,
        paused,
        finishing,
        gate,
    } = context;
    if needs_permission {
        voice_permission::request(cancelled, finishing)?;
    }
    if cancelled.load(Ordering::Acquire) {
        return Err("cancelled");
    }
    if finishing.load(Ordering::Acquire) {
        return Err("failed");
    }
    let (mut capture, mut encoder) = {
        let _guard = gate.lock().map_err(|_| "failed")?;
        if cancelled.load(Ordering::Acquire) {
            return Err("cancelled");
        }
        if finishing.load(Ordering::Acquire) {
            return Err("failed");
        }
        let capture = factory(cancelled.clone(), paused.clone())?;
        if cancelled.load(Ordering::Acquire) {
            return Err("cancelled");
        }
        if finishing.load(Ordering::Acquire) {
            return Err("failed");
        }
        let mut encoder = VoiceEncoder::new(capture.rate()).map_err(|_| "failed")?;
        encoder.set_limit(capture.sample_limit());
        capture.play()?;
        (capture, encoder)
    };
    let mut last_event = Instant::now();
    let mut paused_by_driver = false;
    let mut running_since = Some(Instant::now());
    let mut running_time = Duration::ZERO;
    let mut limited = false;
    loop {
        if cancelled.load(Ordering::Acquire) {
            return Err("cancelled");
        }
        if !limited {
            if let Some(error) = capture.failure() {
                return Err(error);
            }
        }
        if !limited
            && running_time + running_since.map_or(Duration::ZERO, |start| start.elapsed())
                >= Duration::from_secs(15 * 60)
        {
            mark_limit(
                *id,
                &mut *capture,
                paused,
                inner,
                emit,
                encoder.elapsed_ms(),
            );
            limited = true;
        }
        let next = if limited {
            match control.recv_timeout(Duration::from_millis(100)) {
                Ok(command) => Some(command),
                Err(RecvTimeoutError::Disconnected) => return Err("cancelled"),
                Err(RecvTimeoutError::Timeout) => None,
            }
        } else {
            match control.try_recv() {
                Ok(command) => Some(command),
                Err(std::sync::mpsc::TryRecvError::Disconnected) => return Err("cancelled"),
                Err(std::sync::mpsc::TryRecvError::Empty) => None,
            }
        };
        match next {
            Some(Control::Cancel) => return Err("cancelled"),
            Some(Control::Pause) if !limited => {
                paused_by_driver = capture.pause().is_ok();
                if let Some(start) = running_since.take() {
                    running_time += start.elapsed();
                }
            }
            Some(Control::Resume) if !limited => {
                let _guard = gate.lock().map_err(|_| "failed")?;
                if cancelled.load(Ordering::Acquire) {
                    return Err("cancelled");
                }
                if finishing.load(Ordering::Acquire) {
                    continue;
                }
                if paused_by_driver {
                    capture.play()?;
                }
                paused_by_driver = false;
                running_since = Some(Instant::now());
            }
            Some(Control::Finish(reply)) => {
                paused.store(true, Ordering::Release);
                capture.stop();
                if !limited {
                    while let Ok(samples) = capture.try_receive() {
                        if encoder
                            .push(&samples, capture.channels())
                            .map_err(|_| "failed")?
                        {
                            break;
                        }
                    }
                }
                let result = encoder.finish().map_err(|_| "failed");
                let ok = result.is_ok();
                let received = reply.send(result).is_ok();
                return if ok && received {
                    Ok(())
                } else {
                    Err("failed")
                };
            }
            _ => {}
        }
        if limited {
            continue;
        }
        match capture.receive(Duration::from_millis(20)) {
            Ok(samples) => {
                if encoder
                    .push(&samples, capture.channels())
                    .map_err(|_| "failed")?
                {
                    mark_limit(
                        *id,
                        &mut *capture,
                        paused,
                        inner,
                        emit,
                        encoder.elapsed_ms(),
                    );
                    limited = true;
                }
            }
            Err(RecvTimeoutError::Disconnected) => return Err("failed"),
            Err(RecvTimeoutError::Timeout) => {}
        }
        if last_event.elapsed() >= Duration::from_millis(100) {
            if let Ok(mut state) = inner.lock() {
                if state.session.as_ref().is_some_and(|s| s.id == *id) {
                    state.status.elapsed_ms = encoder.elapsed_ms();
                    state.status.level = if state.status.state == "recording" {
                        encoder.level()
                    } else {
                        0
                    };
                    emit(state.status.clone());
                }
            }
            last_event = Instant::now();
        }
    }
}

fn mark_limit(
    id: u64,
    capture: &mut dyn capture::Source,
    paused: &AtomicBool,
    inner: &Mutex<Inner>,
    emit: &Emit,
    elapsed_ms: u64,
) {
    paused.store(true, Ordering::Release);
    capture.stop();
    if let Ok(mut state) = inner.lock() {
        if state
            .session
            .as_ref()
            .is_some_and(|session| session.id == id)
            && state.status.state != "sending"
        {
            state.status.state = "paused";
            state.status.level = 0;
            state.status.elapsed_ms = elapsed_ms;
            state.status.error = Some("limit");
            emit(state.status.clone());
        }
    }
}
