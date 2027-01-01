//! A host has a mouse unless its type says otherwise (`NativeHostConfig::HAS_FINE_POINTER`).
#![allow(unsafe_op_in_unsafe_fn)]

#[path = "support/main_pointer.rs"]
mod main_pointer;
mod support;

#[test]
fn a_host_has_a_mouse_by_default() {
    main_pointer::check(support::mock_doc, true);
}

/// The table of `bake_doc_new`, without a function in it.
#[test]
fn a_host_of_callbacks_has_a_mouse() {
    main_pointer::check(|| bake_core::doc::Doc::new(Default::default(), std::ptr::dangling_mut()), true);
}
