use super::*;

#[test]
fn recovered_row_is_shown_only_when_missing_or_failed() {
    for value in [json!(null), json!({"status":"failed"})] {
        assert_eq!(disposition(&value), 0);
    }
    for value in [
        json!({"status":"sent"}),
        json!({"status":"delivered"}),
        json!({"status":"read"}),
        json!({"status":null}),
    ] {
        assert_eq!(disposition(&value), 1);
    }
    assert_eq!(disposition(&json!({"status":"pending"})), 2);
}

#[test]
fn only_a_full_store_on_a_real_failure_warns() {
    assert!(warns(true, Some(FailedStoreError::Limit)));
    assert!(!warns(false, Some(FailedStoreError::Limit)));
    assert!(!warns(true, Some(FailedStoreError::Storage)));
    assert!(!warns(true, None));
}
