//! Borrow normalized UTF-8 until the synchronous JSI call returns.
use super::{BakeJsiRuntimeRaw, BakeRuntime};
use bake_core::node::Node;
use std::ffi::c_void;

#[derive(Default)]
pub struct KeyEvent<'a> {
    pub key: &'a str,
    pub code: &'a str,
    pub key_code: u32,
    pub down: bool,
    pub shift: bool,
    pub ctrl: bool,
    pub alt: bool,
    pub meta: bool,
    pub is_composing: bool,
    pub repeat: bool,
}

// Mirrors bake_jsi_key_event in bake_jsi_doc.h.
#[repr(C)]
struct RawKeyEvent {
    key: *const u8,
    key_len: usize,
    code: *const u8,
    code_len: usize,
    key_code: u32,
    down: u8,
    shift: u8,
    ctrl: u8,
    alt: u8,
    meta: u8,
    is_composing: u8,
    repeat: u8,
}

unsafe extern "C" {
    fn bake_jsi_dispatch_key_event(
        rt: *mut BakeJsiRuntimeRaw,
        node: *mut c_void,
        event: *const RawKeyEvent,
    ) -> i32;
}

impl BakeRuntime {
    /// Returns the same handled and preventDefault bits as dispatch_event_flags.
    pub fn dispatch_key_event(&self, node: *mut Node, event: KeyEvent<'_>) -> i32 {
        // Supply a valid byte address even for an empty Rust string.
        let bytes = |text: &str| {
            if text.is_empty() {
                c"".as_ptr().cast()
            } else {
                text.as_ptr()
            }
        };
        let raw = RawKeyEvent {
            key: bytes(event.key),
            key_len: event.key.len(),
            code: bytes(event.code),
            code_len: event.code.len(),
            key_code: event.key_code,
            down: event.down.into(),
            shift: event.shift.into(),
            ctrl: event.ctrl.into(),
            alt: event.alt.into(),
            meta: event.meta.into(),
            is_composing: event.is_composing.into(),
            repeat: event.repeat.into(),
        };
        unsafe { bake_jsi_dispatch_key_event(self.raw, node.cast(), &raw) }
    }
}
