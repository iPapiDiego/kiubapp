//! Tabla de la decisión de soltar: un panel usa el alcance como en HEAD; dos
//! exigen que el chat bajo el puntero coincida; inactivo o sin chat no hace nada.
use super::*;

#[test]
fn single_panel_drop_uses_scope_without_waiting_for_pointer() {
    for pointer in [None, Some("a"), Some("b")] {
        assert_eq!(
            decide_drop(true, false, Some("a"), 0, pointer),
            DropDecision::Accept
        );
        assert_eq!(
            decide_drop(true, false, Some("a"), 1, pointer),
            DropDecision::Accept
        );
    }
}

#[test]
fn single_panel_without_chat_or_inactive_does_nothing() {
    for pointer in [None, Some("a")] {
        assert_eq!(
            decide_drop(true, false, None, 0, pointer),
            DropDecision::Ignore
        );
        assert_eq!(
            decide_drop(false, false, Some("a"), 0, pointer),
            DropDecision::Ignore
        );
        assert_eq!(
            decide_drop(false, false, None, 0, pointer),
            DropDecision::Ignore
        );
    }
}

#[test]
fn two_panels_require_the_same_confirmed_destination() {
    assert_eq!(
        decide_drop(true, true, Some("a"), 0, Some("a")),
        DropDecision::Accept
    );
    assert_eq!(
        decide_drop(true, true, Some("a"), 1, Some("a")),
        DropDecision::Accept
    );
    assert_eq!(
        decide_drop(true, true, Some("a"), 1, Some("b")),
        DropDecision::RejectOtherChat
    );
    assert_eq!(
        decide_drop(true, true, Some("a"), 1, None),
        DropDecision::RejectNotReady
    );
    assert_eq!(
        decide_drop(true, true, None, 0, Some("a")),
        DropDecision::RejectNotReady
    );
}

#[test]
fn inactive_drop_does_nothing_in_both_modes() {
    for two in [false, true] {
        assert_eq!(
            decide_drop(false, two, Some("a"), 1, Some("a")),
            DropDecision::Ignore
        );
        assert_eq!(
            decide_drop(false, two, Some("a"), 1, Some("b")),
            DropDecision::Ignore
        );
        assert_eq!(decide_drop(false, two, None, 0, None), DropDecision::Ignore);
    }
}
