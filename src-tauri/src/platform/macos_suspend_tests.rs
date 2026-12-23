use super::*;
use objc2_foundation::{ns_string, NSNotificationCenter};
use std::{cell::Cell, rc::Rc};

#[test]
fn suspend_observer_runs_until_dropped() {
    let center = NSNotificationCenter::defaultCenter();
    let name = ns_string!("whatsapp-app.test.suspend");
    let calls = Rc::new(Cell::new(0));
    let seen = calls.clone();
    let observer = observe(center.clone(), name, move || seen.set(seen.get() + 1));
    // SAFETY: aviso propio de la prueba, sin objeto asociado.
    unsafe { center.postNotificationName_object(name, None) };
    drop(observer);
    unsafe { center.postNotificationName_object(name, None) };
    assert_eq!(calls.get(), 1);
}
