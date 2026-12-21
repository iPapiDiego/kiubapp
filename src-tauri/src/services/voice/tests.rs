use super::{capture::Source, encoder::VoiceEncoder, VoiceService};
use std::sync::{
    atomic::{AtomicBool, Ordering},
    mpsc::{self, Receiver, RecvTimeoutError, Sender, TryRecvError},
    Arc,
};
use std::time::{Duration, Instant};

struct Fake {
    frames: Receiver<Vec<f32>>,
    active: Arc<AtomicBool>,
    dropped: Arc<AtomicBool>,
    failed: Arc<AtomicBool>,
    limit: u64,
}
impl Source for Fake {
    fn play(&self) -> Result<(), &'static str> {
        self.active.store(true, Ordering::SeqCst);
        Ok(())
    }
    fn pause(&self) -> Result<(), &'static str> {
        self.active.store(false, Ordering::SeqCst);
        Ok(())
    }
    fn stop(&mut self) {
        self.active.store(false, Ordering::SeqCst);
    }
    fn receive(&self, timeout: Duration) -> Result<Vec<f32>, RecvTimeoutError> {
        self.frames.recv_timeout(timeout)
    }
    fn try_receive(&self) -> Result<Vec<f32>, TryRecvError> {
        self.frames.try_recv()
    }
    fn rate(&self) -> u32 {
        48_000
    }
    fn channels(&self) -> usize {
        1
    }
    fn failure(&self) -> Option<&'static str> {
        self.failed.load(Ordering::SeqCst).then_some("failed")
    }
    fn sample_limit(&self) -> u64 {
        self.limit
    }
}
impl Drop for Fake {
    fn drop(&mut self) {
        self.active.store(false, Ordering::SeqCst);
        self.dropped.store(true, Ordering::SeqCst);
    }
}
fn wait_for(mut condition: impl FnMut() -> bool) {
    let start = Instant::now();
    while !condition() {
        assert!(start.elapsed() < Duration::from_secs(3), "worker timeout");
        std::thread::sleep(Duration::from_millis(5));
    }
}
type Fixture = (
    VoiceService,
    Sender<Vec<f32>>,
    Arc<AtomicBool>,
    Arc<AtomicBool>,
    Arc<AtomicBool>,
);
fn fixture() -> Fixture {
    fixture_with_limit(super::encoder::MAX_SAMPLES)
}
fn fixture_with_limit(limit: u64) -> Fixture {
    let service = VoiceService::with_emitter(Arc::new(|_| {}));
    service.set_visible(true);
    let (tx, rx) = mpsc::channel();
    let active = Arc::new(AtomicBool::new(false));
    let dropped = Arc::new(AtomicBool::new(false));
    let failed = Arc::new(AtomicBool::new(false));
    let source = Fake {
        frames: rx,
        active: active.clone(),
        dropped: dropped.clone(),
        failed: failed.clone(),
        limit,
    };
    service
        .start_with(
            "123@s.whatsapp.net".into(),
            Box::new(move |_, _| Ok(Box::new(source))),
            false,
        )
        .unwrap();
    wait_for(|| active.load(Ordering::SeqCst));
    (service, tx, active, dropped, failed)
}

#[test]
fn synthetic_ogg_opus_roundtrip_has_headers_granule_and_waveform() {
    let mut encoder = VoiceEncoder::new(44_100).unwrap();
    let stereo: Vec<f32> = (0..44_100)
        .flat_map(|n| {
            let value = ((n as f32 * 440.0 * std::f32::consts::TAU / 44_100.0).sin()) * 0.6;
            [value, value]
        })
        .collect();
    for chunk in stereo.chunks(882) {
        assert!(!encoder.push(chunk, 2).unwrap());
    }
    let encoded = encoder.finish().unwrap();
    assert!((47_998..=48_001).contains(&encoded.samples));
    assert_eq!(encoded.waveform.len(), 64);
    assert!(encoded.waveform.iter().all(|n| (1..=100).contains(n)));
    let mut reader = ogg::reading::PacketReader::new(std::io::Cursor::new(encoded.bytes));
    let head = reader.read_packet().unwrap().unwrap();
    assert!(head.first_in_stream());
    assert_eq!(&head.data[..8], b"OpusHead");
    assert_eq!(head.data[9], 1);
    let pre_skip = u16::from_le_bytes([head.data[10], head.data[11]]) as u64;
    assert_eq!(
        &reader.read_packet().unwrap().unwrap().data[..8],
        b"OpusTags"
    );
    let mut decoder = opus::Decoder::new(48_000, opus::Channels::Mono).unwrap();
    let mut samples = vec![0.0; 5760];
    let mut decoded = 0u64;
    let mut peak = 0.0f32;
    let mut eos = false;
    while let Some(packet) = reader.read_packet().unwrap() {
        let count = decoder
            .decode_float(&packet.data, &mut samples, false)
            .unwrap();
        decoded += count as u64;
        peak = samples[..count]
            .iter()
            .fold(peak, |value, sample| value.max(sample.abs()));
        if packet.last_in_stream() {
            assert_eq!(packet.absgp_page() - pre_skip, encoded.samples);
            eos = true;
        }
    }
    assert!(eos);
    assert!(peak > 0.1);
    assert!(decoded >= encoded.samples + pre_skip && decoded < encoded.samples + pre_skip + 960);
}

#[test]
fn fake_source_state_machine_and_send_release_capture() {
    let (service, tx, active, dropped, _) = fixture();
    assert!(service
        .start_with("other".into(), Box::new(|_, _| Err("failed")), false)
        .is_err());
    tx.send(vec![0.4; 4_800]).unwrap();
    wait_for(|| service.status().unwrap().elapsed_ms >= 100);
    assert_eq!(service.pause().unwrap().state, "paused");
    wait_for(|| !active.load(Ordering::SeqCst));
    assert_eq!(service.resume().unwrap().state, "recording");
    wait_for(|| active.load(Ordering::SeqCst));
    let (id, chat, voice) = service.finish().unwrap();
    assert_eq!(chat, "123@s.whatsapp.net");
    assert_eq!(voice.waveform.len(), 64);
    wait_for(|| dropped.load(Ordering::SeqCst));
    assert!(!active.load(Ordering::SeqCst));
    service.sent(id);
    assert_eq!(service.status().unwrap().state, "idle");
}

#[test]
fn fake_source_is_dropped_on_cancel_chat_change_and_failure() {
    for reason in 0..3 {
        let (service, _tx, active, dropped, failed) = fixture();
        match reason {
            0 => service.cancel(),
            1 => service.cancel_if_chat_changed(Some("456@s.whatsapp.net")),
            _ => failed.store(true, Ordering::SeqCst),
        }
        wait_for(|| dropped.load(Ordering::SeqCst));
        assert!(!active.load(Ordering::SeqCst));
        wait_for(|| service.status().unwrap().state == "idle");
        if reason == 2 {
            assert_eq!(service.status().unwrap().error, Some("failed"));
        }
    }
}

#[test]
fn empty_and_invalid_input_fail_without_microphone() {
    assert!(VoiceEncoder::new(0).is_err());
    let mut encoder = VoiceEncoder::new(48_000).unwrap();
    assert!(encoder.push(&[0.0], 2).is_err());
    assert!(encoder.finish().is_err());
}

#[test]
fn limit_stops_fake_source_and_reports_error() {
    let (service, tx, active, dropped, _) = fixture_with_limit(4_800);
    tx.send(vec![0.2; 4_800]).unwrap();
    wait_for(|| service.status().unwrap().error == Some("limit"));
    assert!(!active.load(Ordering::SeqCst));
    assert_eq!(service.status().unwrap().state, "paused");
    assert_eq!(service.status().unwrap().elapsed_ms, 100);
    assert!(service.resume().is_err());
    let (id, _, audio) = service.finish().unwrap();
    assert_eq!(audio.samples, 4_800);
    wait_for(|| dropped.load(Ordering::SeqCst));
    service.sent(id);
}

#[test]
fn cancellation_during_source_start_prevents_playback() {
    let service = Arc::new(VoiceService::with_emitter(Arc::new(|_| {})));
    service.set_visible(true);
    let (ready_tx, ready_rx) = mpsc::channel();
    let (release_tx, release_rx) = mpsc::channel();
    let (_audio_tx, audio_rx) = mpsc::channel();
    let active = Arc::new(AtomicBool::new(false));
    let dropped = Arc::new(AtomicBool::new(false));
    let source = Fake {
        frames: audio_rx,
        active: active.clone(),
        dropped: dropped.clone(),
        failed: Arc::new(AtomicBool::new(false)),
        limit: 4_800,
    };
    service
        .start_with(
            "123@s.whatsapp.net".into(),
            Box::new(move |cancelled, _| {
                ready_tx.send(cancelled).unwrap();
                release_rx.recv().unwrap();
                Ok(Box::new(source))
            }),
            false,
        )
        .unwrap();
    let cancelled = ready_rx.recv().unwrap();
    let canceller = {
        let service = service.clone();
        std::thread::spawn(move || service.cancel())
    };
    wait_for(|| cancelled.load(Ordering::SeqCst));
    release_tx.send(()).unwrap();
    canceller.join().unwrap();
    wait_for(|| dropped.load(Ordering::SeqCst));
    assert!(!active.load(Ordering::SeqCst));
}

#[test]
fn temporary_files_are_private_and_removed_on_drop_and_restart() {
    use super::temporary::{cleanup, TemporaryVoice};
    use std::os::unix::fs::PermissionsExt;
    let base = std::env::temp_dir().join(format!("voice-test-{}", uuid::Uuid::new_v4()));
    std::fs::create_dir(&base).unwrap();
    let path;
    {
        let temp = TemporaryVoice::create(&base, b"synthetic").unwrap();
        path = temp.path().to_path_buf();
        assert_eq!(
            std::fs::metadata(&path).unwrap().permissions().mode() & 0o777,
            0o600
        );
        assert_eq!(
            std::fs::metadata(path.parent().unwrap())
                .unwrap()
                .permissions()
                .mode()
                & 0o777,
            0o700
        );
    }
    assert!(!path.exists());
    let leftover = TemporaryVoice::create(&base, b"synthetic").unwrap();
    let leftover_path = leftover.path().to_path_buf();
    std::mem::forget(leftover);
    cleanup(&base).unwrap();
    assert!(!leftover_path.exists());
    std::fs::remove_dir_all(base).unwrap();
}

#[test]
fn unavailable_microphone_reports_typed_error_without_real_capture() {
    for error in ["mic_denied", "mic_missing"] {
        let service = VoiceService::with_emitter(Arc::new(|_| {}));
        service.set_visible(true);
        service
            .start_with(
                "123@s.whatsapp.net".into(),
                Box::new(move |_, _| Err(error)),
                false,
            )
            .unwrap();
        wait_for(|| service.status().unwrap().error == Some(error));
        assert_eq!(service.status().unwrap().state, "idle");
    }
}

#[test]
fn cancellation_deletes_registered_temporary_audio() {
    use super::temporary::TemporaryVoice;
    let base = std::env::temp_dir().join(format!("voice-test-{}", uuid::Uuid::new_v4()));
    std::fs::create_dir(&base).unwrap();
    let (service, _tx, _active, dropped, _) = fixture();
    let file = TemporaryVoice::create(&base, b"synthetic").unwrap();
    let id = service.inner.lock().unwrap().session.as_ref().unwrap().id;
    service
        .register_temporary(id, file.path().to_owned())
        .unwrap();
    service.cancel();
    assert!(!file.path().exists());
    wait_for(|| dropped.load(Ordering::SeqCst));
    drop(file);
    std::fs::remove_dir_all(base).unwrap();
}

#[test]
fn event_dispatch_is_rate_limited_and_coalesces_bursts() {
    let (tx, rx) = mpsc::channel();
    let service = VoiceService::with_emitter(Arc::new(move |_| {
        let _ = tx.send(Instant::now());
    }));
    for _ in 0..30 {
        (service.emit)(super::VoiceStatus::default());
    }
    let first = rx.recv_timeout(Duration::from_secs(1)).unwrap();
    for _ in 0..30 {
        (service.emit)(super::VoiceStatus::default());
    }
    let second = rx.recv_timeout(Duration::from_secs(1)).unwrap();
    assert!(second.duration_since(first) >= Duration::from_millis(95));
}

#[test]
fn abandoned_send_releases_source_and_clears_session() {
    let (service, tx, active, dropped, _) = fixture();
    tx.send(vec![0.3; 4_800]).unwrap();
    wait_for(|| service.status().unwrap().elapsed_ms >= 100);
    let pending = service.begin_finish().unwrap();
    drop(pending);
    wait_for(|| dropped.load(Ordering::SeqCst));
    wait_for(|| service.status().unwrap().state == "idle");
    assert!(!active.load(Ordering::SeqCst));
}

#[test]
fn hidden_window_blocks_start_and_stops_active_capture() {
    let service = VoiceService::with_emitter(Arc::new(|_| {}));
    assert!(service
        .start_with(
            "123@s.whatsapp.net".into(),
            Box::new(|_, _| Err("failed")),
            false
        )
        .is_err());
    let (service, _tx, active, dropped, _) = fixture();
    service.set_visible(false);
    assert!(service
        .start_with(
            "123@s.whatsapp.net".into(),
            Box::new(|_, _| Err("failed")),
            false
        )
        .is_err());
    wait_for(|| dropped.load(Ordering::SeqCst));
    assert!(!active.load(Ordering::SeqCst));
}

#[test]
fn send_during_source_start_cannot_start_the_microphone() {
    let service = Arc::new(VoiceService::with_emitter(Arc::new(|_| {})));
    service.set_visible(true);
    let (ready_tx, ready_rx) = mpsc::channel();
    let (release_tx, release_rx) = mpsc::channel();
    let (_audio_tx, audio_rx) = mpsc::channel();
    let active = Arc::new(AtomicBool::new(false));
    let dropped = Arc::new(AtomicBool::new(false));
    let source = Fake {
        frames: audio_rx,
        active: active.clone(),
        dropped: dropped.clone(),
        failed: Arc::new(AtomicBool::new(false)),
        limit: 4_800,
    };
    service
        .start_with(
            "123@s.whatsapp.net".into(),
            Box::new(move |_, paused| {
                ready_tx.send(paused).unwrap();
                release_rx.recv().unwrap();
                Ok(Box::new(source))
            }),
            false,
        )
        .unwrap();
    let paused = ready_rx.recv().unwrap();
    let sender = {
        let service = service.clone();
        std::thread::spawn(move || service.begin_finish().is_ok())
    };
    wait_for(|| paused.load(Ordering::SeqCst));
    release_tx.send(()).unwrap();
    let _ = sender.join().unwrap();
    wait_for(|| dropped.load(Ordering::SeqCst));
    assert!(!active.load(Ordering::SeqCst));
}

fn sending_fixture_with_temp() -> (
    VoiceService,
    u64,
    super::temporary::TemporaryVoice,
    std::path::PathBuf,
) {
    use super::temporary::TemporaryVoice;
    let base = std::env::temp_dir().join(format!("voice-test-{}", uuid::Uuid::new_v4()));
    std::fs::create_dir(&base).unwrap();
    let (service, tx, _active, _dropped, _failed) = fixture();
    tx.send(vec![0.3; 4_800]).unwrap();
    wait_for(|| service.status().unwrap().elapsed_ms >= 100);
    let pending = service.begin_finish().unwrap();
    let id = pending.id;
    let (_, chat, voice) = service.finish_pending(pending).unwrap();
    assert_eq!(chat, "123@s.whatsapp.net");
    assert!(!voice.bytes.is_empty());
    assert_eq!(service.status().unwrap().state, "sending");
    let temp = TemporaryVoice::create(&base, b"synthetic").unwrap();
    service
        .register_temporary(id, temp.path().to_path_buf())
        .unwrap();
    (service, id, temp, base)
}

#[test]
fn sending_survives_chat_change_hide_and_lock_and_cleans_temp_when_done() {
    for reason in 0..3 {
        let (service, id, temp, base) = sending_fixture_with_temp();
        let path = temp.path().to_path_buf();
        match reason {
            0 => service.cancel_if_chat_changed(Some("456@s.whatsapp.net")),
            1 => service.set_visible(false),
            _ => service.cancel_capture(),
        }
        assert_eq!(service.status().unwrap().state, "sending");
        assert!(path.exists());
        assert!(service
            .inner
            .lock()
            .unwrap()
            .session
            .as_ref()
            .is_some_and(|s| s.id == id));
        assert!(service
            .start_with(
                "789@s.whatsapp.net".into(),
                Box::new(|_, _| Err("failed")),
                false
            )
            .is_err());
        service.sent(id);
        assert_eq!(service.status().unwrap().state, "idle");
        assert!(!path.exists());
        drop(temp);
        std::fs::remove_dir_all(base).unwrap();
    }
}

#[test]
fn explicit_cancel_stops_sending_and_deletes_temp() {
    let (service, _id, temp, base) = sending_fixture_with_temp();
    let path = temp.path().to_path_buf();
    service.cancel();
    assert_eq!(service.status().unwrap().state, "idle");
    assert!(service.inner.lock().unwrap().session.is_none());
    assert!(!path.exists());
    drop(temp);
    std::fs::remove_dir_all(base).unwrap();
}

#[test]
fn recording_cancels_on_chat_change_hide_and_lock_and_deletes_temp() {
    use super::temporary::TemporaryVoice;
    for reason in 0..3 {
        let base = std::env::temp_dir().join(format!("voice-test-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir(&base).unwrap();
        let (service, _tx, active, dropped, _) = fixture();
        let id = service.inner.lock().unwrap().session.as_ref().unwrap().id;
        let temp = TemporaryVoice::create(&base, b"synthetic").unwrap();
        let path = temp.path().to_path_buf();
        service.register_temporary(id, path.clone()).unwrap();
        match reason {
            0 => service.cancel_if_chat_changed(Some("456@s.whatsapp.net")),
            1 => service.set_visible(false),
            _ => service.cancel_capture(),
        }
        wait_for(|| dropped.load(Ordering::SeqCst));
        assert!(!active.load(Ordering::SeqCst));
        wait_for(|| service.status().unwrap().state == "idle");
        assert!(!path.exists());
        drop(temp);
        std::fs::remove_dir_all(base).unwrap();
    }
}
