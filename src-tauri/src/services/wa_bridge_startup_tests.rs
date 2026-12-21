use super::*;
use std::time::Instant;

#[test]
fn local_request_waits_briefly_for_an_unavailable_sidecar() {
    let bridge = WaBridge::new();
    let start = Instant::now();
    let result = bridge.request("chats_list", json!({}));
    assert!(matches!(result, Err(BridgeError::Unavailable)));
    let elapsed = start.elapsed();
    assert!(elapsed >= Duration::from_millis(400));
    assert!(elapsed < Duration::from_secs(2));
}
