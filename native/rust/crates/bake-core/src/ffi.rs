//! C ABI exports matching `native/rust/crates/bake-core/include/bake_core.h`.

use std::ffi::c_void;
use std::os::raw::c_char;

mod node;
mod screen;
mod snapshot;
#[cfg(test)]
mod tests;

pub use node::*;
pub use screen::*;
pub use snapshot::*;

use crate::doc::{CommitStats, Doc, HostCallbacks};
use crate::node::Node;

unsafe fn c_str_slice<'a>(ptr: *const c_char, len: usize) -> Option<&'a str> {
    if ptr.is_null() || len == 0 {
        return Some("");
    }
    std::str::from_utf8(std::slice::from_raw_parts(ptr as *const u8, len)).ok()
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn bake_pre_hermes_input(
    name: *const c_char, len: usize, queued: usize, baked: u8, held: u8, pending: u8,
) -> i32 {
    crate::events::pre_hermes_input(
        c_str_slice(name, len).unwrap_or_default(), queued, baked != 0, held != 0, pending != 0,
    ) as i32
}

#[unsafe(no_mangle)]
pub extern "C" fn bake_can_replay_pre_hermes(views_created: i32) -> u8 {
    crate::events::can_replay_pre_hermes(views_created) as u8
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn bake_doc_set_canvas_presenter(doc: *mut Doc, present: Option<crate::doc::CanvasPresenter>) {
    if let Some(doc) = doc.as_mut() {
        doc.present_canvas = present;
    }
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn bake_doc_new(host: *const HostCallbacks, root_view: *mut c_void) -> *mut Doc {
    if host.is_null() {
        return std::ptr::null_mut();
    }
    Box::into_raw(Doc::new(*host, root_view))
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn bake_doc_free(doc: *mut Doc) {
    if !doc.is_null() {
        drop(Box::from_raw(doc));
    }
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn bake_doc_root(doc: *mut Doc) -> *mut Node {
    if doc.is_null() {
        return std::ptr::null_mut();
    }
    (*doc).core.root
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn bake_doc_set_viewport(doc: *mut Doc, w: f32, h: f32) {
    if !doc.is_null() {
        (*doc).core.viewport_w = w;
        (*doc).core.viewport_h = h;
    }
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn bake_doc_set_root_insets(
    doc: *mut Doc,
    top: f32,
    right: f32,
    bottom: f32,
    left: f32,
) {
    if doc.is_null() {
        return;
    }
    (*doc).set_root_insets(top, right, bottom, left);
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn bake_doc_set_environment(
    doc: *mut Doc,
    dark_mode: u8,
    dpr: f32,
    rtl: u8,
    locale: *const c_char,
    locale_len: usize,
) {
    if doc.is_null() {
        return;
    }
    let loc = c_str_slice(locale, locale_len).unwrap_or("en");
    (*doc).set_environment(dark_mode != 0, dpr, rtl != 0, loc);
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn bake_doc_set_font_scale(doc: *mut Doc, font_scale: f32) {
    if doc.is_null() {
        return;
    }
    (*doc).set_font_scale(font_scale);
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn bake_doc_font_scale(doc: *const Doc) -> f32 {
    if doc.is_null() {
        return 1.0;
    }
    (*doc).core.font_scale
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn bake_doc_register_custom_view(
    doc: *mut Doc,
    name: *const c_char,
    len: usize,
) -> u32 {
    if doc.is_null() {
        return 0;
    }
    let Some(s) = c_str_slice(name, len) else {
        return 0;
    };
    if s.is_empty() {
        return 0;
    }
    (*doc).register_custom_view(s)
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn bake_doc_commit(
    doc: *mut Doc,
    w: f32,
    h: f32,
    out: *mut CommitStats,
) {
    if doc.is_null() {
        return;
    }
    let stats = (*doc).commit(w, h);
    if !out.is_null() {
        *out = stats;
    }
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn bake_doc_commit_current(doc: *mut Doc, out: *mut CommitStats) {
    if doc.is_null() {
        return;
    }
    let w = (*doc).core.viewport_w;
    let h = (*doc).core.viewport_h;
    let stats = (*doc).commit(w, h);
    if !out.is_null() {
        *out = stats;
    }
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn bake_doc_drain_release_queue(doc: *mut Doc) -> u32 {
    if doc.is_null() {
        return 0;
    }
    (*doc).drain_release_queue()
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn bake_doc_live_node_count(doc: *const Doc) -> u32 {
    if doc.is_null() {
        return 0;
    }
    (*doc).core.live_nodes
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn bake_doc_view_by_id(
    doc: *const Doc,
    id_utf8: *const c_char,
    id_len: usize,
) -> *mut c_void {
    if doc.is_null() {
        return std::ptr::null_mut();
    }
    let Some(id) = c_str_slice(id_utf8, id_len) else {
        return std::ptr::null_mut();
    };
    (*doc).view_by_id(id)
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn bake_doc_set_external_chrome(
    doc: *mut Doc,
    external_header: u8,
    external_tabbar: u8,
) {
    if doc.is_null() {
        return;
    }
    (*doc).set_external_chrome(external_header != 0, external_tabbar != 0);
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn bake_doc_load_stylesheet(
    doc: *mut Doc,
    css: *const c_char,
    len: usize,
) -> i32 {
    if doc.is_null() || (css.is_null() && len > 0) {
        return 1;
    }
    let Some(s) = c_str_slice(css, len) else {
        return 2;
    };
    (*doc).load_stylesheet(s);
    0
}

/// Set the stylesheet named `key`: a new key appends, a known key is replaced where it stands in
/// the cascade order, and empty `css` removes it (`Doc::set_stylesheet`). Returns 0, or 1 for a
/// null argument and 2 for text that is not UTF-8.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn bake_doc_set_stylesheet(
    doc: *mut Doc,
    key: *const c_char,
    key_len: usize,
    css: *const c_char,
    css_len: usize,
) -> i32 {
    if doc.is_null() || (key.is_null() && key_len > 0) || (css.is_null() && css_len > 0) {
        return 1;
    }
    let (Some(key), Some(css)) = (c_str_slice(key, key_len), c_str_slice(css, css_len)) else {
        return 2;
    };
    (*doc).set_stylesheet(key, css);
    0
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn bake_doc_hit_test(doc: *const Doc, x: f32, y: f32) -> *mut Node {
    doc.as_ref().map_or(std::ptr::null_mut(), |d| d.hit_test(x, y))
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn bake_doc_set_touch_active(doc: *mut Doc, x: f32, y: f32, surface: u8) -> u8 {
    u8::from(doc.as_mut().is_some_and(|d| d.set_host_touch_active(x, y, surface)))
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn bake_doc_tick_motion(doc: *mut Doc, now_ms: f64) -> u32 {
    if doc.is_null() {
        return 0;
    }
    let d = &mut *doc;
    let _ = d.tick_motion_and_flush(now_ms);
    (*doc).core.motion.active_count()
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn bake_doc_measure_text(
    doc: *const Doc,
    utf8: *const c_char,
    len: usize,
    font_size: f32,
    weight: u16,
    max_lines: u8,
    max_w: f32,
    out_w: *mut f32,
    out_h: *mut f32,
) {
    let text = c_str_slice(utf8, len).unwrap_or("");
    let (w, h) = if doc.is_null() {
        let char_w = font_size * 0.6;
        let raw_w = (text.chars().count() as f32) * char_w;
        let line_h = (font_size * 1.25).ceil();
        (raw_w, line_h)
    } else {
        (*doc).measure_text_readonly(text, font_size, weight, max_lines, max_w)
    };
    if !out_w.is_null() {
        *out_w = w;
    }
    if !out_h.is_null() {
        *out_h = h;
    }
}

/// One line of `utf8` in the CSS family list `families_utf8` at `font_size` / `weight` /
/// `italic` (non-zero): its width, as the core lays text in that font out
/// ([`Doc::measure_font_text`]). Canvas `measureText` (`__bakeMeasureText`) calls it.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn bake_doc_measure_font_text(
    doc: *const Doc,
    families_utf8: *const c_char,
    families_len: usize,
    italic: u8,
    utf8: *const c_char,
    len: usize,
    font_size: f32,
    weight: u16,
    out_w: *mut f32,
) {
    let text = c_str_slice(utf8, len).unwrap_or("");
    let families = c_str_slice(families_utf8, families_len).unwrap_or("");
    let w = if doc.is_null() {
        (text.chars().count() as f32) * font_size * 0.6
    } else {
        (*doc).measure_font_text(families, italic != 0, text, font_size, weight)
    };
    if !out_w.is_null() {
        *out_w = w;
    }
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn bake_doc_has_active_motion(doc: *const Doc) -> u8 {
    u8::from(doc.as_ref().is_some_and(|d| !d.motion.is_empty()))
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn bake_doc_root_bg_argb(doc: *const Doc) -> u32 {
    if doc.is_null() {
        return 0;
    }
    (*doc).root_bg_argb()
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn bake_doc_root_scroll_locked(doc: *const Doc) -> u8 {
    if doc.is_null() {
        return 0;
    }
    u8::from((*doc).root_scroll_locked())
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn bake_doc_overlay_backdrop_argb(doc: *const Doc) -> u32 {
    if doc.is_null() {
        return 0;
    }
    (*doc).overlay_backdrop_argb()
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn bake_doc_top_overlay_view(doc: *const Doc) -> *mut c_void {
    if doc.is_null() {
        return std::ptr::null_mut();
    }
    (*doc).top_overlay_view()
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn bake_doc_has_modal(doc: *const Doc) -> u8 {
    if doc.is_null() {
        return 0;
    }
    u8::from((*doc).has_modal())
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn bake_doc_top_modal_view(doc: *const Doc) -> *mut c_void {
    if doc.is_null() {
        return std::ptr::null_mut();
    }
    (*doc).top_modal_view()
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn bake_doc_top_overlay_is_modal(doc: *const Doc) -> u8 {
    if doc.is_null() {
        return 0;
    }
    u8::from((*doc).top_overlay_is_modal())
}

/// The popover a press on `hit` (null: on nothing) light-dismisses, or null: the top auto
/// popover when no modal is open and `hit` is neither inside it nor inside the element that showed
/// it (`Doc::light_dismiss_target`). The host hides it and lets the press go on to `hit`.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn bake_doc_light_dismiss_target(doc: *const Doc, hit: *const Node) -> *mut Node {
    if doc.is_null() {
        return std::ptr::null_mut();
    }
    (*doc).light_dismiss_target(hit).unwrap_or(std::ptr::null_mut())
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn bake_doc_open_sheet_view(doc: *const Doc) -> *mut c_void {
    if doc.is_null() {
        return std::ptr::null_mut();
    }
    (*doc).open_sheet_view()
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn bake_doc_set_modal_viewport(
    doc: *mut Doc,
    w: f32,
    h: f32,
    top: f32,
    right: f32,
    bottom: f32,
    left: f32,
) {
    if doc.is_null() {
        return;
    }
    (*doc).set_modal_viewport(w, h, top, right, bottom, left);
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn bake_doc_clear_modal_viewport(doc: *mut Doc) {
    if doc.is_null() {
        return;
    }
    (*doc).clear_modal_viewport();
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn bake_doc_dismiss_top_overlay(doc: *mut Doc) -> u8 {
    if doc.is_null() {
        return 0;
    }
    u8::from((*doc).dismiss_top_overlay())
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn bake_node_content_height(doc: *const Doc) -> f32 {
    if doc.is_null() {
        return 0.0;
    }
    (*doc).content_height()
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn bake_doc_layout_dump_json(doc: *mut Doc) -> *mut c_char {
    if doc.is_null() {
        return std::ptr::null_mut();
    }
    let json = (*doc).layout_dump_json();
    match std::ffi::CString::new(json) {
        Ok(cs) => cs.into_raw(),
        Err(_) => std::ptr::null_mut(),
    }
}

/// The accessibility tree the core gives assistive technology, as JSON (`Doc::a11y_json`).
/// Free with `bake_core_string_free`.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn bake_doc_a11y_json(doc: *const Doc) -> *mut c_char {
    if doc.is_null() {
        return std::ptr::null_mut();
    }
    match std::ffi::CString::new((*doc).a11y_json()) {
        Ok(cs) => cs.into_raw(),
        Err(_) => std::ptr::null_mut(),
    }
}

/// The error message of an invalid field (`aria-errormessage` while `aria-invalid` is true): the
/// text of the elements it names, owned (free with `bake_core_string_free`), or null when it has
/// none. The same text ends the field's accessible description; a host that shows an error
/// apart from the description (UIKit, where an empty field's value speaks it) reads it here.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn bake_node_a11y_error_message(node: *const Node) -> *mut c_char {
    let text = crate::a11y::name::error_message_text(node);
    if text.is_empty() {
        return std::ptr::null_mut();
    }
    std::ffi::CString::new(text).map_or(std::ptr::null_mut(), |cs| cs.into_raw())
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn bake_core_string_free(ptr: *mut c_char) {
    if !ptr.is_null() {
        drop(std::ffi::CString::from_raw(ptr));
    }
}
