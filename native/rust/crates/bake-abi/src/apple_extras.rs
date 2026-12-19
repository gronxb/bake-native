//! Private Apple host CSS extras C ABI (`bake_apple_extras.h`):
//! - Routes CSS paint effects (`box-shadow` outer/multiple/inset, `outline`, `filter`,
//!   `radial-gradient`, `conic-gradient`, `background-clip: padding-box` with borders)
//!   through `bake_core::paint_effects` to UIKit `BakeEffectsOverlay` via cached per-view bitmaps.
//! - Forwards CSS `font-family`, `font-synthesis`, and `text-shadow` to UIKit `BakeText`,
//!   and hooks `Doc::styled_measure` / `Doc::styled_font_metrics` into `BakeFontFaceRegistry`.

#![allow(unsafe_op_in_unsafe_fn)]

mod cache;
mod effects;
mod mask;
mod styled_text;
mod text_extras;

use std::ffi::c_void;
use std::os::raw::c_char;

use bake_core::doc::NativeDoc as Doc;

use cache::{doc_caches, release_doc_cache};
use effects::{resolve_effective_dpr, sync_backdrop_blur, walk_css_extras};
use mask::sync_masks;
use styled_text::install_styled_text;

pub type BakeAppleStyledMeasureFn = unsafe extern "C" fn(
    ctx: *mut c_void,
    families_csv: *const c_char,
    families_len: usize,
    text: *const c_char,
    text_len: usize,
    font_size: f32,
    weight: u16,
    italic: u8,
    max_lines: u8,
    max_w: f32,
    font_variant_numeric: u8,
    out_w: *mut f32,
    out_h: *mut f32,
) -> bool;

pub type BakeAppleStyledMetricsFn = unsafe extern "C" fn(
    ctx: *mut c_void,
    families_csv: *const c_char,
    families_len: usize,
    font_size: f32,
    weight: u16,
    italic: u8,
    out_ascent: *mut f32,
    out_descent: *mut f32,
    out_normal_line_height: *mut f32,
) -> bool;

pub type BakeAppleEffectsCb = unsafe extern "C" fn(
    ctx: *mut c_void,
    view: *mut c_void,
    pad_left: f32,
    pad_top: f32,
    pad_right: f32,
    pad_bottom: f32,
    width: u32,
    height: u32,
    rgba: *const u8,
    rgba_len: usize,
    suppress_children: u8,
);

pub type BakeAppleClearEffectsCb = unsafe extern "C" fn(ctx: *mut c_void, view: *mut c_void);

pub type BakeAppleTextExtrasCb = unsafe extern "C" fn(
    ctx: *mut c_void,
    view: *mut c_void,
    families_csv: *const c_char,
    families_len: usize,
    font_synthesis: u8,
    text_shadow_spec: *const c_char,
    text_shadow_len: usize,
    font_variant_numeric: u8,
    underline_offset_px: f32,
    placeholder_color_argb: u32,
    has_placeholder_color: u8,
);

pub type BakeAppleBackdropBlurCb =
    unsafe extern "C" fn(ctx: *mut c_void, view: *mut c_void, radius_pt: f32);

#[repr(C)]
pub struct BakeAppleMaskSpec {
    pub url: *const c_char,
    pub url_len: usize,
    pub size_mode: u8,
    pub repeat_mode: u8,
    pub width_auto: u8,
    pub height_auto: u8,
    pub width_pct: f32,
    pub width_px: f32,
    pub height_pct: f32,
    pub height_px: f32,
    pub pos_x_pct: f32,
    pub pos_x_px: f32,
    pub pos_y_pct: f32,
    pub pos_y_px: f32,
    pub mask_mode: u8,
    pub has_gradient: u8,
    pub grad_width: u32,
    pub grad_height: u32,
    pub grad_rgba: *const u8,
    pub grad_rgba_len: usize,
}

pub type BakeAppleMaskCb =
    unsafe extern "C" fn(ctx: *mut c_void, view: *mut c_void, spec: *const BakeAppleMaskSpec);

/// # Safety
/// Use a live native document and its borrowed nodes or null, serialized without
/// reentry. Inputs must be readable and outputs writable for their declared lengths.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn bake_native_doc_install_styled_text(
    doc: *mut Doc,
    measure_fn: Option<BakeAppleStyledMeasureFn>,
    metrics_fn: Option<BakeAppleStyledMetricsFn>,
) {
    install_styled_text(doc, measure_fn, metrics_fn);
}

/// # Safety
/// Use a live native document and its borrowed nodes or null, serialized without
/// reentry. Inputs must be readable and outputs writable for their declared lengths.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn bake_native_doc_sync_css_extras(
    doc: *const Doc,
    ctx: *mut c_void,
    dpr: f32,
    on_effects: Option<BakeAppleEffectsCb>,
    on_clear_effects: Option<BakeAppleClearEffectsCb>,
    on_text_extras: Option<BakeAppleTextExtrasCb>,
) {
    let Some(doc_ref) = doc.as_ref() else { return };
    if doc_ref.root.is_null() {
        return;
    }
    let effective_dpr = resolve_effective_dpr(dpr, doc_ref.dpr);
    let doc_key = doc as usize;
    let Ok(mut map) = doc_caches().lock() else {
        return;
    };
    let cache = map.entry(doc_key).or_default();
    walk_css_extras(
        doc_ref,
        cache,
        ctx,
        doc_ref.root,
        effective_dpr,
        on_effects,
        on_clear_effects,
        on_text_extras,
    );
}

/// # Safety
/// Use a live native document and its borrowed nodes or null, serialized without
/// reentry. Inputs must be readable and outputs writable for their declared lengths.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn bake_native_doc_sync_backdrop_blur(
    doc: *const Doc,
    ctx: *mut c_void,
    on_backdrop_blur: Option<BakeAppleBackdropBlurCb>,
) {
    let Some(doc_ref) = doc.as_ref() else { return };
    if doc_ref.root.is_null() {
        return;
    }
    let Some(cb) = on_backdrop_blur else { return };
    let doc_key = doc as usize;
    let Ok(mut map) = doc_caches().lock() else {
        return;
    };
    let cache = map.entry(doc_key).or_default();
    sync_backdrop_blur(cache, ctx, doc_ref.root, cb);
}

/// # Safety
/// Use a live native document and its borrowed nodes or null, serialized without
/// reentry. Inputs must be readable and outputs writable for their declared lengths.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn bake_native_doc_sync_masks(
    doc: *const Doc,
    ctx: *mut c_void,
    dpr: f32,
    on_mask: Option<BakeAppleMaskCb>,
) {
    let Some(doc_ref) = doc.as_ref() else { return };
    if doc_ref.root.is_null() {
        return;
    }
    let Some(cb) = on_mask else { return };
    let effective_dpr = resolve_effective_dpr(dpr, doc_ref.dpr);
    let doc_key = doc as usize;
    let Ok(mut map) = doc_caches().lock() else {
        return;
    };
    let cache = map.entry(doc_key).or_default();
    sync_masks(cache, ctx, doc_ref.root, effective_dpr, cb);
}

/// # Safety
/// Use a live native document and its borrowed nodes or null, serialized without
/// reentry. Inputs must be readable and outputs writable for their declared lengths.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn bake_native_doc_release_extras(doc: *const Doc) {
    if doc.is_null() {
        return;
    }
    release_doc_cache(doc as usize);
}

#[cfg(test)]
mod tests;
