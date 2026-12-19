//! Styled text font measurement and metrics trampolines into Apple host callbacks.

use std::ffi::c_void;
use std::os::raw::c_char;
use std::sync::{OnceLock, RwLock};

use bake_core::doc::{HostFontMetrics, VNextDoc as Doc};

use super::{BakeAppleStyledMeasureFn, BakeAppleStyledMetricsFn};

#[derive(Clone, Copy, Default)]
struct StyledTextHooks {
    measure: Option<BakeAppleStyledMeasureFn>,
    metrics: Option<BakeAppleStyledMetricsFn>,
}

fn styled_hooks() -> &'static RwLock<StyledTextHooks> {
    static HOOKS: OnceLock<RwLock<StyledTextHooks>> = OnceLock::new();
    HOOKS.get_or_init(|| RwLock::new(StyledTextHooks::default()))
}

#[allow(clippy::too_many_arguments)]
unsafe fn apple_styled_measure_trampoline(
    ctx: *mut c_void,
    families: &[String],
    text: &str,
    font_size: f32,
    weight: u16,
    italic: bool,
    max_lines: u8,
    max_w: f32,
    _word_break: u8,
    font_variant_numeric: u8,
) -> Option<(f32, f32)> {
    if ctx.is_null() || (families.is_empty() && font_variant_numeric == 0) {
        return None;
    }
    let measure_fn = styled_hooks().read().ok()?.measure?;
    let fam_csv = families.join(",");
    let fam_ptr = if fam_csv.is_empty() {
        std::ptr::null()
    } else {
        fam_csv.as_ptr() as *const c_char
    };
    let (mut out_w, mut out_h) = (0.0f32, 0.0f32);
    let ok = measure_fn(
        ctx,
        fam_ptr,
        fam_csv.len(),
        text.as_ptr() as *const c_char,
        text.len(),
        font_size,
        weight,
        u8::from(italic),
        max_lines,
        max_w,
        font_variant_numeric,
        &mut out_w,
        &mut out_h,
    );
    if ok { Some((out_w, out_h)) } else { None }
}

unsafe fn apple_styled_metrics_trampoline(
    ctx: *mut c_void,
    families: &[String],
    font_size: f32,
    weight: u16,
    italic: bool,
) -> Option<HostFontMetrics> {
    if ctx.is_null() || families.is_empty() {
        return None;
    }
    let metrics_fn = styled_hooks().read().ok()?.metrics?;
    let fam_csv = families.join(",");
    let (mut ascent, mut descent, mut normal_lh) = (0.0f32, 0.0f32, 0.0f32);
    let ok = metrics_fn(
        ctx,
        fam_csv.as_ptr() as *const c_char,
        fam_csv.len(),
        font_size,
        weight,
        u8::from(italic),
        &mut ascent,
        &mut descent,
        &mut normal_lh,
    );
    if ok {
        Some(HostFontMetrics {
            ascent,
            descent,
            normal_line_height: normal_lh,
        })
    } else {
        None
    }
}

pub(super) unsafe fn install_styled_text(
    doc: *mut Doc,
    measure_fn: Option<BakeAppleStyledMeasureFn>,
    metrics_fn: Option<BakeAppleStyledMetricsFn>,
) {
    if let Ok(mut guard) = styled_hooks().write() {
        if measure_fn.is_some() {
            guard.measure = measure_fn;
        }
        if metrics_fn.is_some() {
            guard.metrics = metrics_fn;
        }
    }
    let Some(doc) = doc.as_mut() else { return };
    doc.styled_measure = if measure_fn.is_some() {
        Some(apple_styled_measure_trampoline)
    } else {
        None
    };
    doc.styled_font_metrics = if metrics_fn.is_some() {
        Some(apple_styled_metrics_trampoline)
    } else {
        None
    };
}

#[cfg(test)]
mod tests {
    use super::*;
    use bake_host::CHostVTable;

    unsafe extern "C" fn fake_measure(
        _ctx: *mut c_void,
        _fam: *const c_char,
        _fam_len: usize,
        _text: *const c_char,
        text_len: usize,
        font_size: f32,
        _weight: u16,
        _italic: u8,
        _max_lines: u8,
        _max_w: f32,
        font_variant_numeric: u8,
        out_w: *mut f32,
        out_h: *mut f32,
    ) -> bool {
        let factor = if (font_variant_numeric & (1 << 3)) != 0 {
            0.6
        } else {
            0.5
        };
        *out_w = (text_len as f32) * font_size * factor;
        *out_h = font_size;
        true
    }

    unsafe extern "C" fn fake_metrics(
        _ctx: *mut c_void,
        _fam: *const c_char,
        _fam_len: usize,
        font_size: f32,
        _weight: u16,
        _italic: u8,
        out_ascent: *mut f32,
        out_descent: *mut f32,
        out_normal_line_height: *mut f32,
    ) -> bool {
        *out_ascent = font_size * 0.8;
        *out_descent = font_size * 0.2;
        *out_normal_line_height = font_size * 1.2;
        true
    }

    #[test]
    fn installs_and_invokes_styled_text_trampolines_and_guards_empty_inputs() {
        let mut doc = Doc::new_with_host(CHostVTable::default(), std::ptr::null_mut());
        let mut sentinel = 0u8;
        let ctx = (&mut sentinel as *mut u8) as *mut c_void;
        let fams = vec!["Inter".to_owned(), "sans-serif".to_owned()];

        unsafe {
            install_styled_text(&mut *doc, Some(fake_measure), Some(fake_metrics));
            assert!(doc.styled_measure.is_some());
            assert!(doc.styled_font_metrics.is_some());

            // Null ctx or empty families with normal numeric variant must short-circuit to None.
            assert_eq!(
                apple_styled_measure_trampoline(
                    std::ptr::null_mut(),
                    &fams,
                    "hi",
                    16.0,
                    400,
                    false,
                    0,
                    100.0,
                    0,
                    0
                ),
                None
            );
            assert_eq!(
                apple_styled_measure_trampoline(ctx, &[], "hi", 16.0, 400, false, 0, 100.0, 0, 0),
                None
            );

            // Empty families with non-zero font_variant_numeric must still invoke measure_fn.
            assert_eq!(
                apple_styled_measure_trampoline(
                    ctx,
                    &[],
                    "1234",
                    10.0,
                    400,
                    false,
                    0,
                    100.0,
                    0,
                    1 << 3
                ),
                Some((24.0, 10.0))
            );

            assert_eq!(
                apple_styled_measure_trampoline(
                    ctx, &fams, "abcd", 16.0, 400, false, 0, 100.0, 0, 0
                ),
                Some((32.0, 16.0))
            );
            let m = apple_styled_metrics_trampoline(ctx, &fams, 20.0, 700, true).unwrap();
            assert!((m.ascent - 16.0).abs() < 1e-4);
            assert!((m.descent - 4.0).abs() < 1e-4);
            assert!((m.normal_line_height - 24.0).abs() < 1e-4);

            // Clearing on doc detaches doc pointers cleanly.
            install_styled_text(&mut *doc, None, None);
            assert!(doc.styled_measure.is_none());
            assert!(doc.styled_font_metrics.is_none());
        }
    }
}
