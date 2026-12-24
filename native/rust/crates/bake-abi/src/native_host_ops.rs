//! Document-local UIKit typography and raster paint. All callbacks are synchronous.
#![allow(unsafe_op_in_unsafe_fn)]
use bake_core::doc::{HostFontMetrics, NativeDoc};
use std::ffi::{c_char, c_void};

#[path = "native_host_effects.rs"]
mod effects;
pub use effects::*;

type Ptr = *mut c_void;
type Str = *const c_char;
type Measure = unsafe extern "C" fn(Ptr, Str, usize, Str, usize, f32, u16, u8, u8, f32, u8, *mut f32, *mut f32) -> bool;
type EllipsisWidth = unsafe extern "C" fn(Ptr, Str, usize, f32, u16, u8, u8, *mut f32) -> bool;
type Metrics = unsafe extern "C" fn(Ptr, Str, usize, f32, u16, u8, *mut f32, *mut f32, *mut f32) -> bool;
type Advances = unsafe extern "C" fn(Ptr, Str, usize, f32, u16, u8, *mut f32, *mut f32) -> bool;
pub struct NativeStyle {
    ctx: Ptr,
    measure: Option<Measure>,
    metrics: Option<Metrics>,
    advances: Option<Advances>,
    ellipsis: Option<EllipsisWidth>,
    paint: PaintCache,
}

/// # Safety
/// Install once on a live, idle document after set_hooks. Keep the result,
/// callbacks and original context alive through document destruction.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn bake_native_doc_set_styled_text_hooks(
    doc: *mut NativeDoc, measure: Option<Measure>, metrics: Option<Metrics>, ellipsis: Option<EllipsisWidth>,
) -> *mut NativeStyle {
    let Some(doc) = doc.as_mut() else {
        return std::ptr::null_mut();
    };
    let hooks = doc.hooks_mut();
    let state = Box::into_raw(Box::new(NativeStyle {
        ctx: hooks.ctx,
        measure,
        metrics,
        advances: None,
        ellipsis,
        paint: PaintCache::default(),
    }));
    hooks.ctx = state.cast();
    doc.styled_measure = measure.map(|_| measure_styled as _);
    doc.styled_font_metrics = metrics.map(|_| styled_metrics as _);
    doc.ellipsis_width = ellipsis.map(|_| ellipsis_width as _);
    state
}

/// Text fields size themselves by the unrounded advances of `'x'` and `'0'` this reports.
/// # Safety
/// Pass a live, idle document and the handle installed on it, or null.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn bake_native_doc_set_char_advances_hook(
    doc: *mut NativeDoc, state: *mut NativeStyle, advances: Option<Advances>,
) {
    let (Some(doc), Some(state)) = (doc.as_mut(), state.as_mut()) else { return };
    state.advances = advances;
    doc.char_advances = advances.map(|_| char_advances as _);
    doc.invalidate_font_metrics();
}

/// The host draws a paragraph whose parts differ in font from the pieces the core has placed.
/// # Safety
/// Pass a live, idle document before its first commit.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn bake_native_doc_set_places_mixed_fonts(doc: *mut NativeDoc, places: bool) {
    if let Some(doc) = doc.as_mut() {
        doc.places_mixed_fonts = places;
    }
}

/// # Safety
/// Pass the hook context from a live styled document.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn bake_native_style_context(state: *const NativeStyle) -> Ptr {
    state.as_ref().map_or(std::ptr::null_mut(), |s| s.ctx)
}

/// # Safety
/// Release an owned handle once, after its document.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn bake_native_style_free(state: *mut NativeStyle) {
    if !state.is_null() {
        drop(Box::from_raw(state));
    }
}

#[allow(clippy::too_many_arguments)]
unsafe fn measure_styled(
    ctx: Ptr, families: &[String], text: &str, size: f32, weight: u16, italic: bool, lines: u8, width: f32, _: u8,
    numeric: u8,
) -> Option<(f32, f32)> {
    if families.is_empty() && numeric == 0 {
        return None;
    }
    let s = ctx.cast::<NativeStyle>().as_ref()?;
    let measure = s.measure?;
    let csv = families.join(",");
    let (mut w, mut h) = (0., 0.);
    measure(
        s.ctx, csv.as_ptr().cast(), csv.len(), text.as_ptr().cast(), text.len(),
        size, weight, italic.into(), lines, width, numeric, &mut w, &mut h,
    ).then_some((w, h))
}

unsafe fn styled_metrics(
    ctx: Ptr, families: &[String], size: f32, weight: u16, italic: bool,
) -> Option<HostFontMetrics> {
    if families.is_empty() {
        return None;
    }
    let s = ctx.cast::<NativeStyle>().as_ref()?;
    let metrics = s.metrics?;
    let csv = families.join(",");
    let (mut ascent, mut descent, mut normal_line_height) = (0., 0., 0.);
    metrics(
        s.ctx, csv.as_ptr().cast(), csv.len(), size, weight, italic.into(),
        &mut ascent, &mut descent, &mut normal_line_height,
    ).then_some(HostFontMetrics { ascent, descent, normal_line_height, ..Default::default() })
}

unsafe fn char_advances(
    ctx: Ptr, families: &[String], size: f32, weight: u16, italic: bool,
) -> Option<(f32, f32)> {
    let s = ctx.cast::<NativeStyle>().as_ref()?;
    let advances = s.advances?;
    let csv = families.join(",");
    let (mut x, mut zero) = (0., 0.);
    advances(s.ctx, csv.as_ptr().cast(), csv.len(), size, weight, italic.into(), &mut x, &mut zero)
        .then_some((x, zero))
}

unsafe fn ellipsis_width(
    ctx: Ptr, families: &[String], size: f32, weight: u16, italic: bool, numeric: u8,
) -> Option<f32> {
    let s = ctx.cast::<NativeStyle>().as_ref()?;
    let ellipsis = s.ellipsis?;
    let csv = families.join(",");
    let mut width = 0.;
    ellipsis(s.ctx, csv.as_ptr().cast(), csv.len(), size, weight, italic.into(), numeric, &mut width).then_some(width)
}

#[cfg(test)]
#[path = "native_host_effects_tests.rs"]
mod tests;
