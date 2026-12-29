// bake:desktop-surface-v1
use crate::frame_sample_spec::FrameSampleSpec;
use std::ffi::{c_char, c_void};

#[derive(Default)]
pub struct FrameSampleModule;

impl FrameSampleSpec for FrameSampleModule {
    fn view_name(&self) -> String {
        "SampleSwatch".into()
    }
}

#[unsafe(no_mangle)]
pub extern "C" fn bake_surface_FrameSample_v1_name() -> *const c_char {
    c"SampleSwatch".as_ptr()
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn bake_surface_FrameSample_v1_open(
    bytes: *const u8,
    len: usize,
) -> *mut c_void {
    let payload = unsafe { std::slice::from_raw_parts(bytes, len) };
    let advance = payload.windows(9).any(|w| w == br#""advance""#);
    Box::into_raw(Box::new(if advance { 12u8 } else { 0 })).cast()
}

type Emit = unsafe extern "C" fn(*mut c_void, u64, u32, u32, *const u8, usize);

#[unsafe(no_mangle)]
pub unsafe extern "C" fn bake_surface_FrameSample_v1_read(
    handle: *mut c_void,
    last: u64,
    ctx: *mut c_void,
    emit: Emit,
) -> u32 {
    let remaining = unsafe { &mut *handle.cast::<u8>() };
    // Let the host request the next frame without another interaction or JS timer.
    let next = if *remaining == 1 || last == 2 { 2 } else { 1 };
    if next != last {
        let bgra: &[u8] = if next == 1 {
            &[51, 85, 238, 255]
        } else {
            [[136, 204, 17, 255]; 4].as_flattened()
        };
        let side = if next == 1 { 1 } else { 2 };
        unsafe { emit(ctx, next, side, side, bgra.as_ptr(), bgra.len()) };
    }
    *remaining = remaining.saturating_sub(1);
    u32::from(*remaining != 0)
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn bake_surface_FrameSample_v1_close(handle: *mut c_void) {
    drop(unsafe { Box::from_raw(handle.cast::<u8>()) });
}
