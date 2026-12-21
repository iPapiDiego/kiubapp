//! Explicit macOS microphone permission; the user is asked only after start.
use std::sync::atomic::{AtomicBool, Ordering};

#[cfg(target_os = "macos")]
pub fn request(cancelled: &AtomicBool, finishing: &AtomicBool) -> Result<(), &'static str> {
    use block2::RcBlock;
    use objc2_av_foundation::{AVAuthorizationStatus, AVCaptureDevice, AVMediaTypeAudio};
    use std::sync::mpsc;
    use std::time::Duration;

    // SAFETY: AVMediaTypeAudio is Apple's documented audio media constant.
    let audio = unsafe { AVMediaTypeAudio }.ok_or("failed")?;
    // SAFETY: `audio` is a valid AVFoundation media type.
    let status = unsafe { AVCaptureDevice::authorizationStatusForMediaType(audio) };
    if status == AVAuthorizationStatus::Authorized {
        return Ok(());
    }
    if status != AVAuthorizationStatus::NotDetermined {
        return Err("mic_denied");
    }
    let (tx, rx) = mpsc::channel();
    let callback = RcBlock::new(move |granted: objc2::runtime::Bool| {
        let _ = tx.send(granted.as_bool());
    });
    // SAFETY: callback owns its sender and AVFoundation copies the block asynchronously.
    unsafe {
        AVCaptureDevice::requestAccessForMediaType_completionHandler(audio, &callback);
    }
    loop {
        if cancelled.load(Ordering::Acquire) {
            return Err("cancelled");
        }
        if finishing.load(Ordering::Acquire) {
            return Err("failed");
        }
        match rx.recv_timeout(Duration::from_millis(50)) {
            Ok(true) => return Ok(()),
            Ok(false) => return Err("mic_denied"),
            Err(mpsc::RecvTimeoutError::Disconnected) => return Err("failed"),
            Err(mpsc::RecvTimeoutError::Timeout) => {}
        }
    }
}

#[cfg(not(target_os = "macos"))]
pub fn request(cancelled: &AtomicBool, finishing: &AtomicBool) -> Result<(), &'static str> {
    if cancelled.load(Ordering::Acquire) {
        Err("cancelled")
    } else if finishing.load(Ordering::Acquire) {
        Err("failed")
    } else {
        Ok(())
    }
}
