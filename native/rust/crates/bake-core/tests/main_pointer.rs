//! A host has a mouse unless its type says otherwise (`NativeHostConfig::HAS_FINE_POINTER`).
#![allow(unsafe_op_in_unsafe_fn)]

#[path = "support/main_pointer.rs"]
mod main_pointer;
mod support;

#[test]
fn a_host_has_a_mouse_by_default() {
    main_pointer::check(support::mock_doc, true);
}
