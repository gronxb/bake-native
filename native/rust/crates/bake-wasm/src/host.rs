//! Browser WASM host callbacks (`env.env_measure_text`).

#[cfg(target_arch = "wasm32")]
use std::ffi::c_void;

use bake_core::doc::HostCallbacks;

#[cfg(target_arch = "wasm32")]
#[link(wasm_import_module = "env")]
unsafe extern "C" {
    fn env_measure_text(
        ptr: *const u8,
        len: usize,
        font_size: f32,
        weight: u32,
        max_lines: u32,
        max_w: f32,
        out_w: *mut f32,
        out_h: *mut f32,
    );
}

#[cfg(target_arch = "wasm32")]
unsafe extern "C" fn wasm_measure_text(
    _ctx: *mut c_void,
    utf8: *const u8,
    len: usize,
    font_size: f32,
    weight: u16,
    max_lines: u8,
    max_w: f32,
    out_w: *mut f32,
    out_h: *mut f32,
) {
    env_measure_text(
        utf8,
        len,
        font_size,
        weight as u32,
        max_lines as u32,
        max_w,
        out_w,
        out_h,
    );
}

pub(crate) fn studio_host_callbacks() -> HostCallbacks {
    #[cfg_attr(not(target_arch = "wasm32"), allow(unused_mut))]
    let mut cb = HostCallbacks::default();
    #[cfg(target_arch = "wasm32")]
    {
        cb.measure_text = Some(wasm_measure_text);
    }
    cb
}
